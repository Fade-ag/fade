import { usd } from "@/lib/format";

/**
 * Canvas 2D engine behind <ValueChart />: the net-worth (or watched price) line in arcade
 * style. Real points only, monotone-cubic smoothed. Lime above the window's opening value,
 * crimson below, glow + particle trail off the live head, floating +$ deltas on every tick,
 * eased camera on range changes, touch/mouse scrub. rAF runs only while on screen.
 */

export type Pt = readonly [t: number, v: number];

export interface ValueChartInput {
  /** Sorted by time, real values only. */
  points: readonly Pt[];
  /** Visible window in seconds ending now; null = fit every point (ALL). */
  windowSecs: number | null;
  /** "usd" formats deltas/labels as money; "price" as an asset price. */
  unit: "usd" | "price";
  reduced: boolean;
}

type RGB = readonly [number, number, number];
const RIDE: RGB = [184, 255, 44];
const FADE: RGB = [255, 46, 91];
const GOLD: RGB = [245, 197, 66];
const WHITE: RGB = [255, 255, 255];

const rgba = (c: RGB, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: RGB;
}

interface Floater {
  text: string;
  color: RGB;
  born: number;
  x: number;
  y: number;
}

const PAD_TOP = 34;
const PAD_BOTTOM = 26;
const HEAD_GAP = 46; // px kept free right of the head for the particle trail + labels
const MAX_PARTICLES = 140;

/** Fritsch-Carlson monotone cubic tangents for screen points. */
function tangents(xs: number[], ys: number[]): number[] {
  const n = xs.length;
  const m = new Array<number>(n).fill(0);
  if (n < 2) return m;
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1]! - ys[i]!) / Math.max(1e-6, xs[i + 1]! - xs[i]!));
  m[0] = d[0]!;
  m[n - 1] = d[n - 2]!;
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1]! * d[i]! <= 0 ? 0 : (d[i - 1]! + d[i]!) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i]! / d[i]!;
    const b = m[i + 1]! / d[i]!;
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i]!;
      m[i + 1] = t * b * d[i]!;
    }
  }
  return m;
}

function niceStep(range: number, count: number) {
  const raw = range / Math.max(1, count);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}

function compact(v: number, unit: "usd" | "price") {
  const a = Math.abs(v);
  if (unit === "usd" || a >= 1000) return usd(v, { compact: true });
  return `$${v.toLocaleString("en-US", { maximumFractionDigits: a >= 1 ? 2 : 4 })}`;
}

export class ValueChartEngine {
  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private raf = 0;
  private visible = false;
  private lastFrame = 0;
  private input: ValueChartInput = { points: [], windowSecs: 86_400, unit: "usd", reduced: false };

  // camera (eased)
  private cam = { t0: 0, t1: 0, y0: 0, y1: 1, ready: false };

  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  private emitCarry = 0;
  private lastValue: number | null = null;
  private lastT: number | null = null;
  private head = { x: 0, y: 0, above: true, pulse: 0 };
  private scrubX: number | null = null;
  private mono = "ui-monospace, monospace";

  constructor(
    private canvas: HTMLCanvasElement,
    private hooks: {
      onScrub?: (p: Pt | null) => void;
      /** A single tick moved the value by >= 0.5% (viewport coords of the head). */
      onBigMove?: (up: boolean, x: number, y: number) => void;
    } = {},
  ) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2d canvas unavailable");
    this.ctx = ctx;
    this.readFonts();
    void document.fonts?.ready.then(() => this.readFonts());
    canvas.addEventListener("pointermove", this.onPointer);
    canvas.addEventListener("pointerdown", this.onPointer);
    canvas.addEventListener("pointerleave", this.onLeave);
    canvas.addEventListener("pointerup", this.onUp);
    canvas.addEventListener("pointercancel", this.onLeave);
  }

  private readFonts() {
    const mono = getComputedStyle(document.documentElement).getPropertyValue("--font-jetbrains").trim();
    if (mono) this.mono = `${mono}, ui-monospace, monospace`;
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener("pointermove", this.onPointer);
    this.canvas.removeEventListener("pointerdown", this.onPointer);
    this.canvas.removeEventListener("pointerleave", this.onLeave);
    this.canvas.removeEventListener("pointerup", this.onUp);
    this.canvas.removeEventListener("pointercancel", this.onLeave);
  }

  resize(w: number, h: number) {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = Math.max(1, Math.floor(w));
    this.h = Math.max(1, Math.floor(h));
    this.canvas.width = Math.floor(this.w * this.dpr);
    this.canvas.height = Math.floor(this.h * this.dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
    this.draw(0);
  }

  setVisible(v: boolean) {
    if (v === this.visible) return;
    this.visible = v;
    if (v) {
      this.lastFrame = performance.now();
      this.raf = requestAnimationFrame(this.frame);
    } else cancelAnimationFrame(this.raf);
  }

  setInput(input: ValueChartInput) {
    this.input = input;
    const last = input.points[input.points.length - 1];
    if (last) {
      const [t, v] = last;
      if (this.lastValue != null && this.lastT != null && t > this.lastT && v !== this.lastValue) this.onTick(v - this.lastValue, v);
      this.lastValue = v;
      this.lastT = t;
    }
    if (!this.visible) this.draw(0);
  }

  // ---------- events ----------

  private onPointer = (e: PointerEvent) => {
    const r = this.canvas.getBoundingClientRect();
    this.scrubX = clamp(e.clientX - r.left, 0, this.w);
    if (!this.visible) this.draw(0);
  };

  private onLeave = () => {
    this.scrubX = null;
    this.hooks.onScrub?.(null);
    if (!this.visible) this.draw(0);
  };

  private onUp = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") this.onLeave();
  };

  private onTick(delta: number, value: number) {
    if (this.input.reduced) return;
    const up = delta > 0;
    const color = up ? RIDE : FADE;
    const rel = Math.abs(delta) / Math.max(1e-9, Math.abs(value));
    const text = `${up ? "+" : "-"}${usd(Math.abs(delta), { cents: true })}`;
    this.floaters.push({ text, color, born: performance.now(), x: this.head.x, y: this.head.y });
    if (this.floaters.length > 4) this.floaters.shift();
    this.burst(rel >= 0.005 ? 26 : rel >= 0.001 ? 14 : 7, rel >= 0.005 && up ? GOLD : color);
    this.head.pulse = 1;
    if (rel >= 0.005) {
      const r = this.canvas.getBoundingClientRect();
      this.hooks.onBigMove?.(up, r.left + this.head.x, r.top + this.head.y);
    }
  }

  private burst(n: number, color: RGB) {
    for (let i = 0; i < n; i++) {
      const a = Math.PI * (0.55 + Math.random() * 0.9); // mostly leftward
      const s = 30 + Math.random() * 110;
      this.spawn({
        x: this.head.x,
        y: this.head.y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s * (Math.random() < 0.5 ? -1 : 1),
        life: 0,
        max: 0.6 + Math.random() * 0.9,
        size: 0.8 + Math.random() * 1.8,
        color: Math.random() < 0.15 ? WHITE : color,
      });
    }
  }

  private spawn(p: Particle) {
    if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
    this.particles.push(p);
  }

  // ---------- loop ----------

  private frame = (now: number) => {
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.draw(dt);
    if (this.visible) this.raf = requestAnimationFrame(this.frame);
  };

  /** Points inside the camera window, with the value at the window's left edge carried in. */
  private windowed(t0: number): Pt[] {
    const pts = this.input.points;
    if (!pts.length) return [];
    let i = 0;
    while (i < pts.length && pts[i]![0] < t0) i++;
    const out: Pt[] = pts.slice(i);
    if (i > 0) out.unshift([t0, pts[i - 1]![1]]);
    return out;
  }

  private draw(dt: number) {
    const { ctx, w, h, dpr } = this;
    if (!w || !h) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const pts = this.input.points;
    if (!pts.length) return;

    // ---- camera targets
    const nowS = Date.now() / 1000;
    const lastT = pts[pts.length - 1]![0];
    const t1 = Math.max(lastT, Math.min(nowS, lastT + 30));
    const t0 = this.input.windowSecs != null ? t1 - this.input.windowSecs : Math.min(pts[0]![0], t1 - 60);
    const vis = this.windowed(t0);
    let lo = Infinity;
    let hi = -Infinity;
    for (const [, v] of vis) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    if (!Number.isFinite(lo)) {
      lo = pts[pts.length - 1]![1];
      hi = lo;
    }
    // Never blow sub-cent noise up into a cliff: at least 0.4% of the level in view.
    const minSpan = Math.max(Math.abs(hi) * 0.004, 0.01);
    if (hi - lo < minSpan) {
      const mid = (hi + lo) / 2;
      lo = mid - minSpan / 2;
      hi = mid + minSpan / 2;
    }
    const pad = (hi - lo) * 0.14;
    const ty0 = lo - pad;
    const ty1 = hi + pad;

    // Eased while animating; snapped on the first frame and on still redraws.
    const cam = this.cam;
    const k = cam.ready && dt > 0 ? 1 - Math.exp(-dt * 7) : 1;
    cam.t0 += (t0 - cam.t0) * k;
    cam.t1 += (t1 - cam.t1) * k;
    cam.y0 += (ty0 - cam.y0) * k;
    cam.y1 += (ty1 - cam.y1) * k;
    cam.ready = true;

    const plotW = Math.max(10, w - HEAD_GAP);
    const top = PAD_TOP;
    const bot = h - PAD_BOTTOM;
    const xOf = (t: number) => ((t - cam.t0) / Math.max(1, cam.t1 - cam.t0)) * plotW;
    const yOf = (v: number) => bot - ((v - cam.y0) / Math.max(1e-9, cam.y1 - cam.y0)) * (bot - top);

    // ---- grid + labels
    const step = niceStep(cam.y1 - cam.y0, 3);
    ctx.font = `500 10px ${this.mono}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    for (let g = Math.ceil(cam.y0 / step) * step; g <= cam.y1; g += step) {
      const y = Math.round(yOf(g)) + 0.5;
      if (y < top - 6 || y > bot + 2) continue;
      ctx.strokeStyle = "rgba(255,255,255,0.045)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      ctx.fillStyle = "rgba(139,145,155,0.55)";
      ctx.fillText(compact(g, this.input.unit), w - 6, y - 3);
    }

    // ---- series in screen space
    const sv = this.windowed(cam.t0);
    if (!sv.length) return;
    const xs = sv.map(([t]) => xOf(t));
    const ys = sv.map(([, v]) => yOf(v));
    const base = sv[0]![1];
    const yb = clamp(yOf(base), top - 40, bot + 40);
    const m = tangents(xs, ys);
    const path = new Path2D();
    path.moveTo(xs[0]!, ys[0]!);
    for (let i = 0; i < xs.length - 1; i++) {
      const dx = (xs[i + 1]! - xs[i]!) / 3;
      path.bezierCurveTo(xs[i]! + dx, ys[i]! + m[i]! * dx, xs[i + 1]! - dx, ys[i + 1]! - m[i + 1]! * dx, xs[i + 1]!, ys[i + 1]!);
    }
    const hx = xs[xs.length - 1]!;
    const hy = ys[ys.length - 1]!;
    if (xs.length === 1) path.lineTo(hx + 0.01, hy);

    // Area to the baseline, tinted per side.
    const area = new Path2D(path);
    area.lineTo(hx, yb);
    area.lineTo(xs[0]!, yb);
    area.closePath();

    for (const side of ["up", "down"] as const) {
      const color = side === "up" ? RIDE : FADE;
      ctx.save();
      ctx.beginPath();
      if (side === "up") ctx.rect(0, 0, w, yb);
      else ctx.rect(0, yb, w, h - yb);
      ctx.clip();
      const g = ctx.createLinearGradient(0, side === "up" ? top : bot, 0, yb);
      g.addColorStop(0, rgba(color, 0.2));
      g.addColorStop(1, rgba(color, 0));
      ctx.fillStyle = g;
      ctx.fill(area);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.strokeStyle = rgba(color, 0.16);
      ctx.lineWidth = 9;
      ctx.stroke(path);
      ctx.strokeStyle = rgba(color, 0.32);
      ctx.lineWidth = 4.5;
      ctx.stroke(path);
      ctx.strokeStyle = rgba(color, 1);
      ctx.lineWidth = 2.1;
      ctx.stroke(path);
      ctx.restore();
    }

    // Baseline (the window's opening value).
    ctx.save();
    ctx.setLineDash([3, 5]);
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(yb) + 0.5);
    ctx.lineTo(plotW, Math.round(yb) + 0.5);
    ctx.stroke();
    ctx.restore();

    // ---- head
    const above = hy <= yb;
    const color = above ? RIDE : FADE;
    this.head.x = hx;
    this.head.y = hy;
    this.head.above = above;
    const reduced = this.input.reduced;
    if (!reduced && dt > 0) {
      // steady trail
      this.emitCarry += dt * 16;
      while (this.emitCarry >= 1) {
        this.emitCarry -= 1;
        const a = Math.PI + (Math.random() - 0.5) * 1.1;
        const s = 18 + Math.random() * 46;
        this.spawn({
          x: hx,
          y: hy + (Math.random() - 0.5) * 3,
          vx: Math.cos(a) * s,
          vy: Math.sin(a) * s - 6,
          life: 0,
          max: 0.5 + Math.random() * 0.8,
          size: 0.6 + Math.random() * 1.4,
          color,
        });
      }
    }
    // particles
    if (this.particles.length) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const next: Particle[] = [];
      for (const p of this.particles) {
        p.life += dt;
        if (p.life >= p.max) continue;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 1 - dt * 1.6;
        p.vy *= 1 - dt * 1.6;
        const a = 1 - p.life / p.max;
        ctx.fillStyle = rgba(p.color, a * 0.9);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.6 + a * 0.6), 0, Math.PI * 2);
        ctx.fill();
        next.push(p);
      }
      this.particles = next;
      ctx.restore();
    }
    // pulsing ring + dot
    const nowMs = performance.now();
    const cycle = reduced ? 0 : (nowMs % 1600) / 1600;
    this.head.pulse = Math.max(0, this.head.pulse - dt * 2.2);
    if (!reduced) {
      ctx.strokeStyle = rgba(color, 0.55 * (1 - cycle));
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(hx, hy, 4 + cycle * 14, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.save();
    ctx.shadowColor = rgba(color, 0.95);
    ctx.shadowBlur = 16 + this.head.pulse * 18;
    ctx.fillStyle = rgba(color, 1);
    ctx.beginPath();
    ctx.arc(hx, hy, 3.6 + this.head.pulse * 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(hx, hy, 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // floating deltas
    if (this.floaters.length) {
      ctx.save();
      ctx.font = `700 11px ${this.mono}`;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      this.floaters = this.floaters.filter((f) => nowMs - f.born < 1400);
      for (const f of this.floaters) {
        const t = (nowMs - f.born) / 1400;
        ctx.fillStyle = rgba(f.color, 1 - t);
        ctx.fillText(f.text, Math.min(w - 4, hx + HEAD_GAP - 4), clamp(hy - 14 - t * 26, 10, h - 8));
      }
      ctx.restore();
    }

    // ---- scrub
    if (this.scrubX != null) {
      const x = clamp(this.scrubX, xs[0]!, hx);
      let best = 0;
      for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i]! - x) < Math.abs(xs[best]! - x)) best = i;
      const bx = xs[best]!;
      const by = ys[best]!;
      ctx.strokeStyle = "rgba(255,255,255,0.28)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(bx) + 0.5, top - 10);
      ctx.lineTo(Math.round(bx) + 0.5, bot + 6);
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(bx, by, 3.2, 0, Math.PI * 2);
      ctx.fill();
      this.hooks.onScrub?.(sv[best]!);
    }
  }
}
