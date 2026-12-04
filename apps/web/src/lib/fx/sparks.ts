import type { FxPower, FxTone } from "./index";

/**
 * Canvas 2D spark engine: additive glow, white-hot cores cooling into the tone,
 * gravity, drag, short velocity trails. Draw calls are batched by tone x heat bucket,
 * glows are pre-rendered sprites, and only the dirty rect is cleared. rAF runs only
 * while particles live.
 */

type RGB = [number, number, number];

const RAMPS: Record<FxTone, RGB[]> = {
  // hot -> cool
  gold: [
    [255, 255, 255],
    [255, 246, 214],
    [255, 226, 143],
    [245, 197, 66],
    [226, 150, 28],
    [160, 82, 10],
  ],
  ride: [
    [255, 255, 255],
    [243, 255, 214],
    [214, 255, 125],
    [184, 255, 44],
    [122, 190, 10],
    [58, 98, 0],
  ],
  fade: [
    [255, 255, 255],
    [255, 226, 233],
    [255, 140, 166],
    [255, 46, 91],
    [196, 18, 60],
    [110, 6, 28],
  ],
};

const TONES: FxTone[] = ["gold", "ride", "fade"];
const HEAT_STEPS = RAMPS.gold.length;

const KIND_SPARK = 0;
const KIND_EMBER = 1;
const KIND_GLITTER = 2;

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  drag: number;
  grav: number;
  tone: number;
  kind: number;
  seed: number;
}

interface Flare {
  x: number;
  y: number;
  r: number;
  life: number;
  max: number;
  tone: number;
}

interface Ring {
  x: number;
  y: number;
  r: number;
  life: number;
  max: number;
  tone: number;
  delay: number;
  width: number;
}

export interface SparkEngine {
  burst(o: { x: number; y: number; power: FxPower; tone: FxTone; reduced: boolean }): void;
  resize(): void;
  destroy(): void;
}

const MAX_PARTICLES = 900;
const rand = (a: number, b: number) => a + Math.random() * (b - a);

function rgba(c: RGB, a: number) {
  return `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`;
}

function makeGlow(tone: FxTone): HTMLCanvasElement {
  const size = 64;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  if (!g) return c;
  const ramp = RAMPS[tone];
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, rgba(ramp[0], 1));
  grad.addColorStop(0.12, rgba(ramp[1], 0.9));
  grad.addColorStop(0.32, rgba(ramp[3], 0.42));
  grad.addColorStop(0.62, rgba(ramp[4], 0.12));
  grad.addColorStop(1, rgba(ramp[5], 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

export function createSparkEngine(canvas: HTMLCanvasElement, getScale: () => number): SparkEngine {
  const ctx = canvas.getContext("2d", { alpha: true });
  const parts: Particle[] = [];
  const pool: Particle[] = [];
  const flares: Flare[] = [];
  const rings: Ring[] = [];
  const glows = TONES.map(makeGlow);
  let raf = 0;
  let last = 0;
  let ts = 1;
  let dpr = 1;
  let w = 0;
  let h = 0;
  // dirty rect from the previous frame (css px)
  let dirty: [number, number, number, number] | null = null;
  // batch paths: [tone][kind][heat]
  const buckets: Particle[][] = Array.from({ length: TONES.length * 3 * HEAT_STEPS }, () => []);

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    dirty = null;
  }

  function take(): Particle {
    return (
      pool.pop() ?? { x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, size: 1, drag: 0, grav: 0, tone: 0, kind: 0, seed: 0 }
    );
  }

  function spawn(
    x: number,
    y: number,
    tone: number,
    kind: number,
    speed: [number, number],
    life: [number, number],
    size: [number, number],
    drag: number,
    grav: number,
    lift: number,
  ) {
    if (parts.length >= MAX_PARTICLES) pool.push(parts.shift() as Particle);
    const p = take();
    const a = Math.random() * Math.PI * 2;
    // Skew toward slower speeds; a few fast streaks read as "hot".
    const s = speed[0] + (speed[1] - speed[0]) * Math.pow(Math.random(), 1.7);
    p.x = x;
    p.y = y;
    p.vx = Math.cos(a) * s;
    p.vy = Math.sin(a) * s - lift * s;
    p.max = p.life = rand(life[0], life[1]);
    p.size = rand(size[0], size[1]);
    p.drag = drag * rand(0.8, 1.25);
    p.grav = grav * rand(0.75, 1.2);
    p.tone = tone;
    p.kind = kind;
    p.seed = Math.random() * 1000;
    parts.push(p);
  }

  function burst(o: { x: number; y: number; power: FxPower; tone: FxTone; reduced: boolean }) {
    if (!ctx) return;
    const t = Math.max(0, TONES.indexOf(o.tone));
    const { x, y } = o;
    if (o.reduced) {
      for (let i = 0; i < 8; i++) spawn(x, y, t, KIND_SPARK, [90, 240], [0.22, 0.4], [1.4, 2], 3.2, 500, 0.2);
      flares.push({ x, y, r: 26, life: 0.22, max: 0.22, tone: t });
    } else if (o.power === 1) {
      for (let i = 0; i < 30; i++) spawn(x, y, t, KIND_SPARK, [160, 560], [0.32, 0.72], [1.3, 2.2], 2.4, 1300, 0.32);
      for (let i = 0; i < 6; i++) spawn(x, y, t, KIND_GLITTER, [40, 160], [0.6, 1.1], [1, 1.6], 3.4, 160, 0.6);
      flares.push({ x, y, r: 46, life: 0.24, max: 0.24, tone: t });
    } else if (o.power === 2) {
      for (let i = 0; i < 70; i++) spawn(x, y, t, KIND_SPARK, [220, 820], [0.42, 1.0], [1.4, 2.5], 2.2, 1350, 0.34);
      for (let i = 0; i < 10; i++) spawn(x, y, t, KIND_EMBER, [60, 260], [0.7, 1.3], [2.2, 3.2], 3, 420, 0.5);
      for (let i = 0; i < 16; i++) spawn(x, y, t, KIND_GLITTER, [40, 220], [0.9, 1.6], [1, 1.7], 3.6, 140, 0.6);
      flares.push({ x, y, r: 80, life: 0.3, max: 0.3, tone: t });
      rings.push({ x, y, r: 0, life: 0.42, max: 0.42, tone: t, delay: 0, width: 2.5 });
    } else {
      for (let i = 0; i < 140; i++) spawn(x, y, t, KIND_SPARK, [280, 1150], [0.5, 1.4], [1.5, 2.8], 2, 1400, 0.36);
      for (let i = 0; i < 22; i++) spawn(x, y, t, KIND_EMBER, [80, 360], [0.9, 1.7], [2.4, 3.6], 2.8, 380, 0.55);
      for (let i = 0; i < 34; i++) spawn(x, y, t, KIND_GLITTER, [50, 300], [1.2, 2.3], [1, 1.9], 3.6, 120, 0.65);
      flares.push({ x, y, r: 130, life: 0.38, max: 0.38, tone: t });
      rings.push({ x, y, r: 0, life: 0.5, max: 0.5, tone: t, delay: 0, width: 3 });
      rings.push({ x, y, r: 0, life: 0.62, max: 0.62, tone: t, delay: 0.09, width: 1.5 });
    }
    if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  }

  function frame(now: number) {
    raf = 0;
    if (!ctx) return;
    // Real dt (clamped) x eased global time scale.
    const realDt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    ts += (getScale() - ts) * (1 - Math.exp(-realDt * 9));
    const dt = realDt * ts;

    // Clear only what we drew last frame.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (dirty) ctx.clearRect(dirty[0], dirty[1], dirty[2] - dirty[0], dirty[3] - dirty[1]);
    else ctx.clearRect(0, 0, w, h);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const grow = (x: number, y: number, pad: number) => {
      if (x - pad < minX) minX = x - pad;
      if (y - pad < minY) minY = y - pad;
      if (x + pad > maxX) maxX = x + pad;
      if (y + pad > maxY) maxY = y + pad;
    };

    ctx.globalCompositeOperation = "lighter";

    // Flares (core bloom). Light reads as instant: barely dilated by slow-mo.
    const flareDt = realDt * Math.max(ts, 0.7);
    for (let i = flares.length - 1; i >= 0; i--) {
      const f = flares[i];
      f.life -= flareDt;
      if (f.life <= 0) {
        flares.splice(i, 1);
        continue;
      }
      const k = f.life / f.max;
      const r = f.r * (0.4 + (1 - Math.pow(k, 2)) * 0.6);
      ctx.globalAlpha = Math.pow(k, 1.6) * 0.7;
      ctx.drawImage(glows[f.tone], f.x - r, f.y - r, r * 2, r * 2);
      grow(f.x, f.y, r);
    }

    // Shock rings.
    for (let i = rings.length - 1; i >= 0; i--) {
      const g = rings[i];
      if (g.delay > 0) {
        g.delay -= dt;
        continue;
      }
      g.life -= dt;
      if (g.life <= 0) {
        rings.splice(i, 1);
        continue;
      }
      const k = 1 - g.life / g.max;
      const ease = 1 - Math.pow(1 - k, 3);
      g.r = 6 + ease * (g.width > 2 ? 150 : 210);
      ctx.globalAlpha = Math.pow(1 - k, 2.4) * 0.45;
      ctx.strokeStyle = rgba(RAMPS[TONES[g.tone]][3], 1);
      ctx.lineWidth = g.width * (1 - k * 0.7);
      ctx.beginPath();
      ctx.arc(g.x, g.y, g.r, 0, Math.PI * 2);
      ctx.stroke();
      grow(g.x, g.y, g.r + 4);
    }

    // Integrate + bucket.
    for (const b of buckets) b.length = 0;
    const damp = (d: number) => Math.exp(-d * dt);
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life -= dt;
      if (p.life <= 0 || p.y > h + 40) {
        pool.push(p);
        parts[i] = parts[parts.length - 1];
        parts.pop();
        continue;
      }
      const d = damp(p.drag);
      p.vx *= d;
      p.vy = p.vy * d + p.grav * dt;
      if (p.kind === KIND_GLITTER) p.vx += Math.sin(p.seed + p.life * 9) * 40 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const heat = Math.pow(p.life / p.max, p.kind === KIND_EMBER ? 0.6 : 0.85);
      const step = Math.min(HEAT_STEPS - 1, Math.floor((1 - heat) * HEAT_STEPS));
      buckets[(p.tone * 3 + p.kind) * HEAT_STEPS + step].push(p);
    }

    // Glow sprites under hot sparks (capped).
    let glowBudget = 260;
    for (let i = 0; i < parts.length && glowBudget > 0; i++) {
      const p = parts[i];
      const heat = p.life / p.max;
      if (p.kind === KIND_GLITTER || heat < 0.3) continue;
      glowBudget--;
      const r = p.size * (p.kind === KIND_EMBER ? 7 : 5) * (0.5 + heat);
      ctx.globalAlpha = 0.22 + heat * 0.38;
      ctx.drawImage(glows[p.tone], p.x - r, p.y - r, r * 2, r * 2);
      grow(p.x, p.y, r);
    }

    // Streaks: one stroke per (tone, kind, heat) bucket.
    const trail = 0.026 * Math.sqrt(ts);
    ctx.lineCap = "round";
    for (let tone = 0; tone < TONES.length; tone++) {
      const ramp = RAMPS[TONES[tone]];
      for (let kind = 0; kind < 3; kind++) {
        for (let step = 0; step < HEAT_STEPS; step++) {
          const list = buckets[(tone * 3 + kind) * HEAT_STEPS + step];
          if (list.length === 0) continue;
          const fade = 1 - step / HEAT_STEPS;
          if (kind === KIND_GLITTER) {
            // Twinkling specks.
            ctx.fillStyle = rgba(ramp[Math.min(step + 1, HEAT_STEPS - 1)], 1);
            for (const p of list) {
              const tw = 0.35 + 0.65 * Math.abs(Math.sin(p.seed + p.life * 16));
              ctx.globalAlpha = Math.min(1, fade * 1.4) * tw;
              const s = p.size * (0.7 + tw * 0.5);
              ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
              grow(p.x, p.y, s + 2);
            }
            continue;
          }
          ctx.globalAlpha = Math.min(1, 0.35 + fade * 0.9);
          ctx.strokeStyle = rgba(ramp[step], 1);
          let size = 0;
          ctx.beginPath();
          for (const p of list) {
            const tx = p.x - p.vx * trail * (kind === KIND_EMBER ? 0.5 : 1);
            const ty = p.y - p.vy * trail * (kind === KIND_EMBER ? 0.5 : 1);
            ctx.moveTo(tx, ty);
            ctx.lineTo(p.x, p.y);
            size += p.size;
            grow(p.x, p.y, 6);
            grow(tx, ty, 6);
          }
          ctx.lineWidth = (size / list.length) * (0.55 + fade * 0.6);
          ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";

    const alive = parts.length > 0 || flares.length > 0 || rings.length > 0;
    dirty = alive && minX < maxX ? [Math.max(0, minX), Math.max(0, minY), Math.min(w, maxX), Math.min(h, maxY)] : null;
    if (alive) raf = requestAnimationFrame(frame);
    else ctx.clearRect(0, 0, w, h);
  }

  resize();

  return {
    burst,
    resize,
    destroy() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      parts.length = 0;
      flares.length = 0;
      rings.length = 0;
    },
  };
}
