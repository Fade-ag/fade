"use client";

import { useSyncExternalStore } from "react";
import { getTimeScale, subscribeTimeScale } from "@/lib/fx/time";

/**
 * FADE sound kit. Web Audio synthesis only (no files): FM bells, modal chip clacks,
 * filtered noise, pitch envelopes. Master bus: slow-mo muffle -> glue compressor ->
 * limiter. Nothing plays before the first user gesture. Mute persists ("fade:sfx").
 */

const KEY = "fade:sfx";

// ---------------------------------------------------------------- mute store

let enabledCache: boolean | null = null;
const muteListeners = new Set<() => void>();

function readStored(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

function enabled(): boolean {
  if (typeof window === "undefined") return false;
  if (enabledCache == null) enabledCache = readStored();
  return enabledCache;
}

function setEnabled(on: boolean) {
  if (typeof window === "undefined") return;
  enabledCache = on;
  try {
    window.localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // private mode: keep it for this session
  }
  if (graph) {
    const t = graph.ctx.currentTime;
    graph.master.gain.cancelScheduledValues(t);
    graph.master.gain.setTargetAtTime(on ? MASTER : 0, t, 0.015);
  }
  muteListeners.forEach((l) => l());
}

// ---------------------------------------------------------------- audio graph

const MASTER = 0.9;

interface Graph {
  ctx: AudioContext;
  master: GainNode;
  /** Muffled in slow-mo. */
  bus: GainNode;
  /** Bypasses the slow-mo muffle (heartbeat). */
  dry: GainNode;
  reverb: GainNode;
  dilate: BiquadFilterNode;
  white: AudioBuffer;
  pink: AudioBuffer;
}

let graph: Graph | null = null;
let unlocked = false;

function makeNoise(ctx: AudioContext, pink: boolean): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * 2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (!pink) {
      d[i] = w;
      continue;
    }
    // Paul Kellet's economy pink filter.
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
  }
  return buf;
}

function makeImpulse(ctx: AudioContext, secs: number, decay: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * secs);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const k = i / len;
      // Darker as it decays: one-pole lowpass whose cutoff falls over time.
      const a = 0.25 + 0.7 * k;
      lp = lp * a + (Math.random() * 2 - 1) * (1 - a);
      d[i] = lp * Math.pow(1 - k, decay) * (i < ctx.sampleRate * 0.004 ? i / (ctx.sampleRate * 0.004) : 1);
    }
  }
  return buf;
}

/** Soft clip: unity below -6 dBFS, smooth saturation toward -0.2 dBFS (input headroom +12 dB). */
function clipCurve(): Float32Array<ArrayBuffer> {
  const n = 4096;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const u = Math.abs(x) * 4;
    const y = u < 0.5 ? u : 0.5 + 0.48 * Math.tanh((u - 0.5) / 0.48);
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

function build(): Graph | null {
  const AC =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  const ctx = new AC({ latencyHint: "interactive" });
  const t0 = ctx.currentTime;

  const dilate = ctx.createBiquadFilter();
  dilate.type = "lowpass";
  dilate.frequency.value = 18000;
  dilate.Q.value = 0.5;

  const bus = ctx.createGain();
  const dry = ctx.createGain();
  const reverb = ctx.createGain();
  const conv = ctx.createConvolver();
  conv.buffer = makeImpulse(ctx, 1.5, 3.2);
  const ret = ctx.createGain();
  ret.gain.value = 0.3;
  const pre = ctx.createGain();

  bus.connect(dilate);
  reverb.connect(conv).connect(ret).connect(dilate);
  dilate.connect(pre);
  dry.connect(pre);

  // Glue compressor. Chrome's compressor swallows transients for its first few hundred ms,
  // so the bus starts on a dry bypass and crossfades into it once it has settled.
  const glue = ctx.createDynamicsCompressor();
  glue.threshold.value = -16;
  glue.knee.value = 10;
  glue.ratio.value = 3;
  glue.attack.value = 0.003;
  glue.release.value = 0.15;
  const viaGlue = ctx.createGain();
  const bypass = ctx.createGain();
  viaGlue.gain.setValueAtTime(0, t0);
  viaGlue.gain.setValueAtTime(0, t0 + 0.35);
  viaGlue.gain.linearRampToValueAtTime(1, t0 + 0.6);
  bypass.gain.setValueAtTime(1, t0);
  bypass.gain.setValueAtTime(1, t0 + 0.35);
  bypass.gain.linearRampToValueAtTime(0, t0 + 0.6);
  const post = ctx.createGain();
  pre.connect(glue).connect(viaGlue).connect(post);
  pre.connect(bypass).connect(post);

  // Mute gain, then a soft-clip safety stage (no lookahead, transparent below -6 dBFS).
  const master = ctx.createGain();
  master.gain.value = enabled() ? MASTER : 0;
  const headroom = ctx.createGain();
  headroom.gain.value = 0.25;
  const clip = ctx.createWaveShaper();
  clip.curve = clipCurve();
  clip.oversample = "2x";
  post.connect(master).connect(headroom).connect(clip).connect(ctx.destination);

  const g: Graph = { ctx, master, bus, dry, reverb, dilate, white: makeNoise(ctx, false), pink: makeNoise(ctx, true) };

  // Slow-mo: everything but the heartbeat goes muffled and far away.
  const syncDilate = () => {
    const slow = getTimeScale() < 1;
    g.dilate.frequency.setTargetAtTime(slow ? 1400 : 18000, ctx.currentTime, slow ? 0.12 : 0.25);
  };
  syncDilate();
  subscribeTimeScale(syncDilate);
  return g;
}

/** Create/resume the context on a real user gesture (capture phase, before app handlers). */
function onGesture() {
  unlocked = true;
  if (!graph) graph = build();
  if (graph && graph.ctx.state !== "running") void graph.ctx.resume().catch(() => {});
}

if (typeof window !== "undefined") {
  for (const ev of ["pointerdown", "pointerup", "touchend", "keydown", "click"]) {
    window.addEventListener(ev, onGesture, { capture: true, passive: true });
  }
}

/** The graph, or null when muted, before the first gesture, or while hidden. */
function ready(): Graph | null {
  if (typeof window === "undefined" || !unlocked || !enabled()) return null;
  if (document.visibilityState === "hidden") return null;
  if (!graph) graph = build();
  return graph;
}

// ---------------------------------------------------------------- voices

interface OutOpts {
  /** Reverb send 0..1. */
  send?: number;
  pan?: number;
  /** Route around the slow-mo muffle. */
  dry?: boolean;
  gain?: number;
}

function out(g: Graph, o: OutOpts = {}): GainNode {
  const v = g.ctx.createGain();
  v.gain.value = (o.gain ?? 1) * trim;
  let node: AudioNode = v;
  if (o.pan) {
    const p = g.ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, o.pan));
    v.connect(p);
    node = p;
  }
  node.connect(o.dry ? g.dry : g.bus);
  if (o.send) {
    const s = g.ctx.createGain();
    s.gain.value = o.send;
    node.connect(s).connect(g.reverb);
  }
  return v;
}

/** Percussive envelope: ~silent -> peak in `attack`, exponential fall over `decay`. */
function perc(p: AudioParam, t: number, peak: number, attack: number, decay: number) {
  p.cancelScheduledValues(t);
  p.setValueAtTime(0.0001, t);
  p.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + Math.max(0.0005, attack));
  p.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

interface ToneOpts {
  t: number;
  f: number;
  to?: number;
  /** Seconds for the pitch move (default: whole decay). */
  glide?: number;
  type?: OscillatorType;
  gain: number;
  attack?: number;
  decay: number;
  detune?: number;
}

function tone(g: Graph, dest: AudioNode, o: ToneOpts) {
  const osc = g.ctx.createOscillator();
  const amp = g.ctx.createGain();
  osc.type = o.type ?? "sine";
  osc.frequency.setValueAtTime(o.f, o.t);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, o.t + (o.glide ?? (o.attack ?? 0.002) + o.decay));
  if (o.detune) osc.detune.value = o.detune;
  perc(amp.gain, o.t, o.gain, o.attack ?? 0.002, o.decay);
  osc.connect(amp).connect(dest);
  osc.start(o.t);
  osc.stop(o.t + (o.attack ?? 0.002) + o.decay + 0.05);
}

interface FmOpts {
  t: number;
  f: number;
  ratio: number;
  /** Modulation index at the attack; it decays with the note (bright -> pure). */
  index: number;
  gain: number;
  attack?: number;
  decay: number;
}

/** Two-operator FM voice: bells, keys, glassy digital tones. */
function fm(g: Graph, dest: AudioNode, o: FmOpts) {
  const c = g.ctx.createOscillator();
  const m = g.ctx.createOscillator();
  const depth = g.ctx.createGain();
  const amp = g.ctx.createGain();
  const attack = o.attack ?? 0.002;
  c.frequency.setValueAtTime(o.f, o.t);
  m.frequency.setValueAtTime(o.f * o.ratio, o.t);
  const d0 = o.index * o.f * o.ratio;
  depth.gain.setValueAtTime(d0, o.t);
  depth.gain.exponentialRampToValueAtTime(Math.max(1, d0 * 0.04), o.t + attack + o.decay * 0.7);
  perc(amp.gain, o.t, o.gain, attack, o.decay);
  m.connect(depth).connect(c.frequency);
  c.connect(amp).connect(dest);
  const end = o.t + attack + o.decay + 0.05;
  m.start(o.t);
  c.start(o.t);
  m.stop(end);
  c.stop(end);
}

interface NoiseOpts {
  t: number;
  dur: number;
  gain: number;
  type?: BiquadFilterType;
  f: number;
  to?: number;
  q?: number;
  attack?: number;
  pink?: boolean;
}

function noise(g: Graph, dest: AudioNode, o: NoiseOpts) {
  const src = g.ctx.createBufferSource();
  const buf = o.pink ? g.pink : g.white;
  src.buffer = buf;
  const filt = g.ctx.createBiquadFilter();
  filt.type = o.type ?? "bandpass";
  filt.frequency.setValueAtTime(o.f, o.t);
  if (o.to) filt.frequency.exponentialRampToValueAtTime(o.to, o.t + o.dur);
  filt.Q.value = o.q ?? 1;
  const amp = g.ctx.createGain();
  perc(amp.gain, o.t, o.gain, o.attack ?? 0.001, o.dur);
  src.connect(filt).connect(amp).connect(dest);
  const offset = Math.random() * Math.max(0, buf.duration - o.dur - 0.1);
  src.start(o.t, offset);
  src.stop(o.t + (o.attack ?? 0.001) + o.dur + 0.05);
}

/** One ceramic chip clack: noise transient + inharmonic modal partials + a little body. */
function clack(g: Graph, dest: AudioNode, t: number, pitch: number, level: number) {
  noise(g, dest, { t, dur: 0.012, gain: 0.22 * level, type: "highpass", f: 3800, q: 0.7 });
  const modes: [number, number, number][] = [
    [2630, 0.09, 0.075],
    [4110, 0.06, 0.052],
    [6080, 0.035, 0.034],
    [7930, 0.018, 0.022],
  ];
  for (const [f, gain, decay] of modes) tone(g, dest, { t, f: f * pitch, gain: gain * level, attack: 0.0008, decay });
  tone(g, dest, { t, f: 460 * pitch, to: 300 * pitch, gain: 0.05 * level, attack: 0.001, decay: 0.035 });
}

// ---------------------------------------------------------------- throttle

/** Loudness balance (measured offline: short-term loudness, steady-state bus). */
const TRIM: Record<string, number> = {
  click: 2.24,
  tick: 2.5,
  pop: 2,
  swipe: 2.5,
  chip: 1.8,
  countdown: 2.24,
  whoosh: 1.9,
  heartbeat: 0.9,
  rankup: 1.2,
  win: 1.2,
};
let trim = 1;

const lastPlayed = new Map<string, number>();
function gate(name: string, minMs: number): Graph | null {
  const g = ready();
  if (!g) return null;
  const now = performance.now();
  if (now - (lastPlayed.get(name) ?? -1e9) < minMs) return null;
  lastPlayed.set(name, now);
  trim = TRIM[name] ?? 1;
  return g;
}

const at = (g: Graph, delay = 0) => g.ctx.currentTime + 0.005 + delay;
const jitter = (amt: number) => 1 + (Math.random() * 2 - 1) * amt;

// ---------------------------------------------------------------- the kit

let tickTock = false;

export const sfx = {
  /** Button press: glassy tap with a soft body. */
  click() {
    const g = gate("click", 25);
    if (!g) return;
    const t = at(g);
    const o = out(g);
    noise(g, o, { t, dur: 0.016, gain: 0.09, type: "bandpass", f: 5200, q: 0.9 });
    tone(g, o, { t, f: 2100 * jitter(0.03), to: 1250, gain: 0.045, attack: 0.001, decay: 0.04 });
    tone(g, o, { t, f: 240, to: 150, gain: 0.03, attack: 0.001, decay: 0.04 });
  },

  /** Bet placed: two ceramic chip clacks. */
  chip() {
    const g = gate("chip", 60);
    if (!g) return;
    const t = at(g);
    const p = jitter(0.025);
    clack(g, out(g, { pan: -0.15, send: 0.08 }), t, p, 1);
    clack(g, out(g, { pan: 0.15, send: 0.08 }), t + 0.058, p * 1.07, 0.8);
  },

  /** Win: FM key arpeggio over a sub impact, sparkle tail. */
  win() {
    const g = gate("win", 400);
    if (!g) return;
    const t = at(g);
    const hit = out(g, { send: 0.1 });
    tone(g, hit, { t, f: 110, to: 52, gain: 0.2, attack: 0.002, decay: 0.32 });
    const notes = [587.33, 739.99, 880, 1174.66, 1318.51];
    notes.forEach((f, i) => {
      const o = out(g, { pan: (i % 2 ? 0.22 : -0.22) * (i / notes.length + 0.4), send: 0.34 });
      fm(g, o, { t: t + i * 0.068, f, ratio: 2.001, index: 1.1, gain: 0.05, attack: 0.003, decay: 0.95 - i * 0.06 });
      tone(g, o, { t: t + i * 0.068, f: f * 2, gain: 0.008, attack: 0.002, decay: 0.5 });
    });
    noise(g, out(g, { send: 0.3 }), { t: t + 0.24, dur: 0.75, gain: 0.018, type: "highpass", f: 7500, q: 0.5, attack: 0.08 });
  },

  /** Loss: sub drop + detuned saws tape-stopping into a closing filter. */
  rekt() {
    const g = gate("rekt", 400);
    if (!g) return;
    const t = at(g);
    const o = out(g, { send: 0.22 });
    tone(g, o, { t, f: 150, to: 36, gain: 0.26, attack: 0.002, decay: 0.42 });
    const lp = g.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = 6;
    lp.frequency.setValueAtTime(2600, t);
    lp.frequency.exponentialRampToValueAtTime(170, t + 0.7);
    lp.connect(o);
    for (const det of [-9, 9]) {
      tone(g, lp, { t, f: 196, to: 41, glide: 0.72, type: "sawtooth", detune: det, gain: 0.05, attack: 0.004, decay: 0.75 });
    }
    tone(g, lp, { t: t + 0.02, f: 207.65, to: 44, glide: 0.7, type: "square", gain: 0.018, attack: 0.004, decay: 0.7 });
    noise(g, o, { t, dur: 0.22, gain: 0.05, type: "bandpass", f: 900, to: 260, q: 0.8 });
  },

  /** Reel change: short air swipe ending on a soft detent. dir 1 = next, -1 = previous. */
  swipe(dir: 1 | -1 = 1) {
    const g = gate("swipe", 80);
    if (!g) return;
    const t = at(g);
    const o = out(g, { pan: 0, send: 0.06 });
    const up = dir >= 0;
    noise(g, o, { t, dur: 0.17, gain: 0.11, type: "bandpass", f: up ? 650 : 2800, to: up ? 2900 : 700, q: 0.9, attack: 0.03, pink: true });
    tone(g, o, { t: t + 0.13, f: 1650 * jitter(0.02), gain: 0.016, attack: 0.001, decay: 0.022 });
    tone(g, o, { t: t + 0.12, f: 150, to: 95, gain: 0.04, attack: 0.002, decay: 0.06 });
  },

  /** Last-minute clock tick (alternates tick / tock). */
  tick() {
    const g = gate("tick", 180);
    if (!g) return;
    const t = at(g);
    tickTock = !tickTock;
    const o = out(g, { pan: tickTock ? 0.08 : -0.08, send: 0.05 });
    noise(g, o, { t, dur: 0.008, gain: 0.05, type: "highpass", f: 3600, q: 0.7 });
    tone(g, o, { t, f: tickTock ? 1850 : 1420, gain: 0.05, attack: 0.0008, decay: 0.026 });
    tone(g, o, { t, f: tickTock ? 3700 : 2840, gain: 0.012, attack: 0.0006, decay: 0.012 });
  },

  /** Lub-dub. Deep, with upper harmonics so phone speakers still carry it. Skips the slow-mo muffle. */
  heartbeat(intensity = 1) {
    const g = gate("heartbeat", 250);
    if (!g) return;
    const t = at(g);
    const k = Math.max(0.4, Math.min(1.4, intensity));
    const o = out(g, { dry: true, send: 0.08 });
    const beat = (bt: number, f0: number, f1: number, lvl: number) => {
      tone(g, o, { t: bt, f: f0, to: f1, gain: 0.55 * lvl * k, attack: 0.006, decay: 0.17 });
      tone(g, o, { t: bt, f: f0 * 2.02, to: f1 * 2, type: "triangle", gain: 0.09 * lvl * k, attack: 0.005, decay: 0.1 });
      noise(g, o, { t: bt, dur: 0.05, gain: 0.16 * lvl * k, type: "lowpass", f: 320, q: 0.8, attack: 0.004 });
    };
    beat(t, 92, 50, 1);
    beat(t + 0.19, 82, 56, 0.72);
  },

  /** Chat bubble: rising water-drop pop, slightly different every time. */
  pop() {
    const g = gate("pop", 55);
    if (!g) return;
    const t = at(g);
    const p = jitter(0.07);
    const o = out(g, { pan: (Math.random() * 2 - 1) * 0.3, send: 0.06 });
    tone(g, o, { t, f: 480 * p, to: 1150 * p, glide: 0.05, gain: 0.07, attack: 0.002, decay: 0.085 });
    tone(g, o, { t: t + 0.004, f: 2300 * p, gain: 0.008, attack: 0.001, decay: 0.03 });
    noise(g, o, { t, dur: 0.005, gain: 0.03, type: "highpass", f: 4200 });
  },

  /** Big transition: pink-noise swell sweeping across the stereo field. */
  whoosh() {
    const g = gate("whoosh", 200);
    if (!g) return;
    const t = at(g);
    const pan = g.ctx.createStereoPanner();
    pan.pan.setValueAtTime(-0.6, t);
    pan.pan.linearRampToValueAtTime(0.6, t + 0.55);
    const o = out(g, { send: 0.2 });
    pan.connect(o);
    const src = g.ctx.createBufferSource();
    src.buffer = g.pink;
    const bp = g.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 1.3;
    bp.frequency.setValueAtTime(320, t);
    bp.frequency.exponentialRampToValueAtTime(2600, t + 0.26);
    bp.frequency.exponentialRampToValueAtTime(520, t + 0.6);
    const amp = g.ctx.createGain();
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(0.32, t + 0.24);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.62);
    src.connect(bp).connect(amp).connect(pan);
    src.start(t, Math.random());
    src.stop(t + 0.7);
    tone(g, o, { t, f: 70, to: 130, glide: 0.3, type: "sawtooth", gain: 0.012, attack: 0.2, decay: 0.35 });
  },

  /** Rank up: riser into a fast FM arpeggio and a sub hit. */
  rankup() {
    const g = gate("rankup", 500);
    if (!g) return;
    const t = at(g);
    noise(g, out(g, { send: 0.15 }), { t, dur: 0.24, gain: 0.05, type: "highpass", f: 1800, to: 9000, q: 0.6, attack: 0.18 });
    const t1 = t + 0.2;
    const notes = [783.99, 1046.5, 1318.51, 1567.98, 2093];
    notes.forEach((f, i) => {
      const o = out(g, { pan: -0.3 + (i / (notes.length - 1)) * 0.6, send: 0.4 });
      fm(g, o, { t: t1 + i * 0.05, f, ratio: 2.005, index: 0.9, gain: 0.045, attack: 0.002, decay: 0.7 });
    });
    tone(g, out(g, { send: 0.1 }), { t: t1, f: 98, to: 49, gain: 0.2, attack: 0.002, decay: 0.3 });
    noise(g, out(g, { send: 0.35 }), { t: t1 + 0.18, dur: 0.8, gain: 0.02, type: "highpass", f: 8000, q: 0.5, attack: 0.05 });
  },

  /** Someone else's big bet: thump, a cascade of chips, gold shimmer. */
  bigbet() {
    const g = gate("bigbet", 300);
    if (!g) return;
    const t = at(g);
    const o = out(g, { send: 0.12 });
    tone(g, o, { t, f: 125, to: 42, gain: 0.3, attack: 0.002, decay: 0.3 });
    noise(g, o, { t, dur: 0.06, gain: 0.12, type: "lowpass", f: 520, q: 0.7 });
    for (let i = 0; i < 6; i++) {
      const dt = 0.04 + i * 0.045 + Math.random() * 0.025;
      clack(g, out(g, { pan: (Math.random() * 2 - 1) * 0.5, send: 0.14 }), t + dt, jitter(0.08), 0.85 - i * 0.09);
    }
    const s = out(g, { send: 0.4 });
    fm(g, s, { t: t + 0.08, f: 1567.98, ratio: 3.01, index: 0.55, gain: 0.028, decay: 0.75 });
    fm(g, s, { t: t + 0.12, f: 2349.32, ratio: 3.01, index: 0.45, gain: 0.02, decay: 0.7 });
  },

  /** Countdown beep. n > 0: short; n = 0: the final, longer and an octave up. */
  countdown(n = 1) {
    const g = gate(`countdown`, 150);
    if (!g) return;
    const t = at(g);
    const final = n <= 0;
    const o = out(g, { send: final ? 0.25 : 0.12, dry: true });
    const f = final ? 1760 : 880;
    fm(g, o, { t, f, ratio: 2, index: 0.35, gain: final ? 0.08 : 0.065, attack: 0.003, decay: final ? 0.5 : 0.14 });
    tone(g, o, { t, f: f / 2, type: "triangle", gain: final ? 0.04 : 0.025, attack: 0.003, decay: final ? 0.45 : 0.12 });
  },

  isEnabled: enabled,
  setEnabled,
};

export type SfxName = Exclude<keyof typeof sfx, "isEnabled" | "setEnabled">;

// ---------------------------------------------------------------- mute hook

function subscribeMute(l: () => void) {
  muteListeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    enabledCache = readStored();
    l();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    muteListeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

const serverOn = () => true;

/** Mute toggle state for the header sound button (persisted, synced across tabs). */
export function useSfx() {
  const on = useSyncExternalStore(subscribeMute, enabled, serverOn);
  return {
    on,
    toggle() {
      const next = !enabled();
      setEnabled(next);
      if (next) sfx.click();
    },
  };
}
