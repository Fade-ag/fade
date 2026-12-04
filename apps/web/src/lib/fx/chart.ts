import { price as fmtPrice } from "@/lib/format";
import { sfx } from "@/lib/sfx";
import { fx, fxBeat } from "./index";
import type { PriceLast, PricePoint } from "./price";
import { getTimeScale, holdSlowmo, prefersReducedMotion } from "./time";

/**
 * Canvas 2D engine behind <PriceChart />. Draws only real points (monotone-cubic smoothed),
 * eases a camera (time window + price range) that tightens on the target as expiry nears,
 * runs the last-10s finale (slow-mo hold, heartbeat, 3-2-1, target lock) and the settle
 * freeze. The component starts/stops it from IntersectionObserver.
 */

export interface ChartInput {
  points: PricePoint[];
  last: PriceLast | null;
  target: number;
  direction: "above" | "below";
  /** unix seconds */
  created: number;
  close: number;
  expiry: number;
  status: "open" | "settled" | "void";
  outcome: "ride" | "fade" | null;
  settlePrice: number | null;
  variant: "card" | "full";
  finale: boolean;
}

type RGB = readonly [number, number, number];
const RIDE: RGB = [184, 255, 44];
const FADE: RGB = [255, 46, 91];
const CHROME: RGB = [217, 221, 227];
const WHITE: RGB = [255, 255, 255];
const INK: RGB = [7, 8, 10];

const FINALE_SECS = 10;
const CARD_MAX_SPAN = 30 * 60;

const rgba = (c: RGB, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Last index with points[i][0] <= t, or -1. */
function lastAtOrBefore(points: PricePoint[], t: number): number {
  let lo = 0;
  let hi = points.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

const priceCache = new Map<number, string>();
function fmt(p: number) {
  let s = priceCache.get(p);
  if (s == null) {
    if (priceCache.size > 400) priceCache.clear();
    s = fmtPrice(p);
    priceCache.set(p, s);
  }
  return s;
}

function niceStep(range: number, count: number) {
  const raw = range / Math.max(1, count);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}

// One chart at a time owns the finale sounds (the most recent to enter it).
const finaleOwners: ChartEngine[] = [];

export class ChartEngine {
  private ctx: CanvasRenderingContext2D | null;
  private input: ChartInput | null = null;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private raf = 0;
  private running = false;
  private strong = false;
  private lastFrame = 0;
  private frameNo = 0;
  private ts = 1;
  private dash = 0;
  private pulseT = 0;

  // camera: right edge offset from "now", window span (s), price center + half range
  private cam = { rOff: 0, span: 1, c: 0, half: 1, ready: false };
  private headP = NaN;
  private lastTickT = -1;
  private ripple = 1;
  private lead: "ride" | "fade" | null = null;
  private lastFlip = 0;

  private finaleOn = false;
  private finaleT = 0;
  private releaseSlow: (() => void) | null = null;
  private nextBeat = 0;
  private beat = 0;
  private lastCount = -1;
  private shownDigit = -1;

  private settledAtStart: boolean | null = null;
  private settleStart = 0;

  private fonts = { mono: "ui-monospace, monospace", sans: "ui-sans-serif, system-ui, sans-serif" };
  private widths = new Map<string, number>();
  private xs = new Float64Array(1024);
  private ys = new Float64Array(1024);
  private ms = new Float64Array(1024);

  constructor(
    private canvas: HTMLCanvasElement,
    private digits: HTMLElement | null,
  ) {
    this.ctx = canvas.getContext("2d");
    this.readFonts();
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        this.widths.clear();
        this.readFonts();
      });
    }
  }

  private readFonts() {
    const cs = getComputedStyle(document.documentElement);
    const mono = cs.getPropertyValue("--font-jetbrains").trim();
    const sans = cs.getPropertyValue("--font-grotesk").trim();
    if (mono) this.fonts.mono = `${mono}, ui-monospace, monospace`;
    if (sans) this.fonts.sans = `${sans}, ui-sans-serif, system-ui, sans-serif`;
  }

  setInput(next: ChartInput) {
    const prev = this.input;
    if (this.settledAtStart == null) this.settledAtStart = next.status !== "open";
    if (prev && prev.status === "open" && next.status !== "open") this.settleStart = performance.now();
    this.input = next;
  }

  resize(cssW: number, cssH: number) {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = cssW;
    this.h = cssH;
    this.canvas.width = Math.max(1, Math.round(cssW * this.dpr));
    this.canvas.height = Math.max(1, Math.round(cssH * this.dpr));
    if (!this.running) this.drawOnce();
  }

  /** visible: any pixel on screen. strong: at least half on screen (may own the finale). */
  setVisible(visible: boolean, strong: boolean) {
    this.strong = strong;
    if (visible && !this.running) {
      this.running = true;
      this.lead = null;
      this.lastFrame = performance.now();
      this.raf = requestAnimationFrame(this.frame);
    } else if (!visible && this.running) {
      this.running = false;
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.endFinale();
    }
    if (!strong) this.endFinale();
  }

  destroy() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.endFinale();
  }

  private drawOnce() {
    if (!this.input || this.w < 4 || this.h < 4) return;
    this.lastFrame = performance.now();
    this.step(this.lastFrame, true);
  }

  private frame = (now: number) => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    this.step(now, false);
  };

  private endFinale() {
    if (this.releaseSlow) {
      this.releaseSlow();
      this.releaseSlow = null;
    }
    const i = finaleOwners.indexOf(this);
    if (i >= 0) finaleOwners.splice(i, 1);
    this.finaleOn = false;
    this.showDigit(-1);
  }

  private showDigit(n: number) {
    const el = this.digits;
    if (!el || n === this.shownDigit) return;
    this.shownDigit = n;
    if (n < 0) {
      el.style.opacity = "0";
      return;
    }
    el.textContent = String(n);
    el.style.opacity = "1";
    if (!prefersReducedMotion()) {
      el.animate(
        [
          { transform: "scale(1.35)", opacity: 0, filter: "blur(6px)" },
          { transform: "scale(1)", opacity: 1, filter: "blur(0px)" },
        ],
        { duration: 420, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
      );
    }
  }

  private width(text: string, font: string) {
    const key = `${font}|${text}`;
    let v = this.widths.get(key);
    if (v == null && this.ctx) {
      this.ctx.font = font;
      v = this.ctx.measureText(text).width;
      this.widths.set(key, v);
    }
    return v ?? text.length * 7;
  }

  private step(now: number, force: boolean) {
    const ctx = this.ctx;
    const inp = this.input;
    if (!ctx || !inp || this.w < 4 || this.h < 4) return;

    const realDt = clamp((now - this.lastFrame) / 1000, 0, 0.1);
    this.lastFrame = now;
    const reduced = prefersReducedMotion();
    this.ts += (getTimeScale() - this.ts) * (1 - Math.exp(-realDt * 6));
    const dt = realDt * this.ts;
    this.pulseT += dt;
    this.frameNo++;

    const { points, last, target, created, expiry, status } = inp;
    const card = inp.variant === "card";
    const open = status === "open";
    const wall = Date.now() / 1000;
    const lastPointT = points.length ? points[points.length - 1][0] : 0;
    // Pyth publish time can run a hair ahead of a slow device clock: never draw ticks past "now".
    const nowT = open ? Math.min(expiry, Math.max(wall, Math.min(lastPointT, wall + 5))) : expiry;
    const remaining = Math.max(0, expiry - nowT);
    const total = Math.max(60, expiry - created);

    // ---- head price (the value shown at "now")
    let headTarget: number | null = null;
    if (status === "settled" && inp.settlePrice != null && Number.isFinite(inp.settlePrice)) headTarget = inp.settlePrice;
    else if (open && wall < expiry) headTarget = last?.price ?? (points.length ? points[points.length - 1][1] : null);
    else {
      const i = lastAtOrBefore(points, expiry);
      headTarget = i >= 0 ? points[i][1] : (last?.price ?? null);
    }
    if (headTarget != null) {
      if (!Number.isFinite(this.headP) || reduced) this.headP = headTarget;
      else this.headP += (headTarget - this.headP) * (1 - Math.exp(-dt * 7));
    }
    const hasHead = Number.isFinite(this.headP);
    if (last && last.t !== this.lastTickT) {
      if (this.lastTickT > 0 && open && !reduced) this.ripple = 0;
      this.lastTickT = last.t;
    }
    if (this.ripple < 1) this.ripple = Math.min(1, this.ripple + dt / 0.9);

    // ---- finale: last 10s, on screen, open
    const inFinale = inp.finale && open && this.strong && wall < expiry && expiry - wall <= FINALE_SECS;
    if (inFinale && !this.finaleOn) {
      this.finaleOn = true;
      this.finaleT = 0;
      if (!finaleOwners.includes(this)) finaleOwners.push(this);
      this.releaseSlow = holdSlowmo();
      this.nextBeat = 0;
      this.lastCount = -1;
    }
    const owner = finaleOwners[finaleOwners.length - 1] === this;
    if (this.finaleOn) {
      this.finaleT += realDt;
      const left = expiry - wall;
      if (owner && left > 0 && now >= this.nextBeat) {
        const urgency = 1 - clamp(left / FINALE_SECS, 0, 1);
        sfx.heartbeat(0.8 + urgency * 0.5);
        fxBeat(urgency);
        this.beat = 1;
        this.nextBeat = now + lerp(1050, 430, urgency);
        if (this.digits && !reduced) {
          this.digits.animate([{ transform: "scale(1.07)" }, { transform: "scale(1)" }], {
            duration: 360,
            easing: "cubic-bezier(0.2, 0.8, 0.3, 1)",
          });
        }
      }
      const secs = Math.ceil(left);
      if (owner && secs !== this.lastCount) {
        if (secs <= 3 && secs >= 1) sfx.countdown(secs);
        if (secs <= 0 && this.lastCount > 0) sfx.countdown(0);
        this.lastCount = secs;
      }
      this.showDigit(left > 0 ? Math.max(1, secs) : -1);
      // Hold the dilation a moment past expiry, then let go.
      if (!open || left < -0.9 || !this.strong) this.endFinale();
    }
    this.beat = Math.max(0, this.beat - realDt * 2.6);
    // Finale lock eases in over 1.4s and holds while the battle waits for settlement.
    const settling = open && wall >= expiry;
    const lock = settling ? 1 : this.finaleOn ? clamp(this.finaleT / 1.4, 0, 1) : 0;
    const lockE = lock * lock * (3 - 2 * lock);

    // ---- settle freeze, then reveal the whole battle
    const settleLive = this.settleStart > 0 && !open;
    const sinceSettle = settleLive ? (now - this.settleStart) / 1000 : 99;
    const frozen = settleLive && sinceSettle < 2.6;
    const wholeView = !open && (this.settledAtStart || !frozen);

    // ---- camera target
    const minSpan = card ? 40 : 48;
    const maxSpan = Math.max(minSpan * 1.5, card ? Math.min(total * 1.06, CARD_MAX_SPAN) : total * 1.06);
    // Real data inside the battle so far (history may be short or missing): never frame
    // more empty time than we have points for.
    const firstT = points.length ? Math.max(points[0][0], created) : nowT;
    const dataSpan = Math.max(0, Math.min(nowT, expiry) - firstT);
    const zSpan = clamp(remaining * 3, minSpan, maxSpan);
    let span: number;
    let rOff: number;
    if (wholeView) {
      span = Math.max(Math.min(total, dataSpan) * 1.1, minSpan);
      rOff = 0.07 * span;
    } else {
      span = Math.min(zSpan, Math.max(minSpan, dataSpan / 0.6));
      rOff = Math.min(remaining, 0.3 * span) + 0.05 * span;
      const floorL = created - 0.03 * span;
      if (nowT + rOff - span < floorL) rOff = floorL + span - nowT;
    }

    // price extent of what is on screen
    const x1t = nowT + rOff;
    const x0t = x1t - span;
    let lo = Infinity;
    let hi = -Infinity;
    const tLimit = open ? nowT : expiry;
    const i0 = Math.max(0, lastAtOrBefore(points, x0t));
    for (let i = i0; i < points.length && points[i][0] <= tLimit; i++) {
      const p = points[i][1];
      if (p < lo) lo = p;
      if (p > hi) hi = p;
    }
    if (hasHead) {
      lo = Math.min(lo, this.headP);
      hi = Math.max(hi, this.headP);
    }
    lo = Math.min(lo, target);
    hi = Math.max(hi, target);
    if (status === "settled" && inp.settlePrice != null) {
      lo = Math.min(lo, inp.settlePrice);
      hi = Math.max(hi, inp.settlePrice);
    }
    const minHalf = Math.abs(target) * (card ? 0.0006 : 0.00045) || 1e-6;
    let c = (lo + hi) / 2;
    let half = Math.max((hi - lo) / 2, minHalf) * (card ? 1.28 : 1.22);
    if (!wholeView && hasHead) {
      // Zoom toward the target as the window tightens.
      const z = Math.pow(clamp((maxSpan - zSpan) / Math.max(1, maxSpan - minSpan), 0, 1), 0.8);
      const fHalf = Math.max(Math.abs(this.headP - target) * 0.5 * 1.75, minHalf * 1.2);
      c = lerp(c, (this.headP + target) / 2, z);
      half = lerp(half, fHalf, z);
      if (lockE > 0) {
        // Finale: target dead center, head kept in frame.
        c = lerp(c, target, lockE);
        half = lerp(half, Math.max(Math.abs(this.headP - target) * 1.45, minHalf), lockE);
      }
    }

    const cam = this.cam;
    if (!cam.ready || force) {
      cam.rOff = rOff;
      cam.span = span;
      cam.c = c;
      cam.half = half;
      cam.ready = true;
    } else if (!frozen) {
      const rate = reduced ? 14 : this.finaleOn ? 2.4 : settleLive ? 1.8 : 3.2;
      const k = 1 - Math.exp(-(reduced ? realDt : dt) * rate);
      cam.rOff += (rOff - cam.rOff) * k;
      cam.span *= Math.pow(span / cam.span, k);
      cam.c += (c - cam.c) * k;
      cam.half *= Math.pow(half / cam.half, k);
    }

    // Idle frames at 30fps: nothing is moving fast.
    const calm =
      !this.finaleOn &&
      !settleLive &&
      this.ripple >= 1 &&
      Math.abs(span / cam.span - 1) < 0.002 &&
      Math.abs(half / cam.half - 1) < 0.002 &&
      (!hasHead || headTarget == null || Math.abs(headTarget - this.headP) < cam.half * 0.001);
    if (calm && !force && this.frameNo % 2 === 1) return;

    this.draw(ctx, inp, {
      nowT,
      x0: nowT + cam.rOff - cam.span,
      x1: nowT + cam.rOff,
      y0: cam.c - cam.half,
      y1: cam.c + cam.half,
      reduced,
      settleLive,
      sinceSettle,
      dt,
      now,
    });
  }

  private draw(
    ctx: CanvasRenderingContext2D,
    inp: ChartInput,
    v: {
      nowT: number;
      x0: number;
      x1: number;
      y0: number;
      y1: number;
      reduced: boolean;
      settleLive: boolean;
      sinceSettle: number;
      dt: number;
      now: number;
    },
  ) {
    const { w: W, h: H } = this;
    const card = inp.variant === "card";
    const open = inp.status === "open";
    const { points, target, expiry, close } = inp;
    const { x0, x1, y0, y1 } = v;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const padR = card ? 0 : 66;
    const padT = card ? 12 : 18;
    const padB = card ? 12 : 16;
    const px = 0;
    const py = padT;
    const pw = W - padR;
    const ph = H - padT - padB;
    const xOf = (t: number) => px + ((t - x0) / (x1 - x0)) * pw;
    const yOf = (p: number) => py + (1 - (p - y0) / (y1 - y0)) * ph;

    const aboveIsRide = inp.direction === "above";
    const aboveC = aboveIsRide ? RIDE : FADE;
    const belowC = aboveIsRide ? FADE : RIDE;
    const yT = yOf(target);
    const yTc = clamp(yT, -2, H + 2);
    const hasHead = Number.isFinite(this.headP);
    const headSide: "ride" | "fade" | null = !hasHead || this.headP === target
      ? null
      : (this.headP > target) === aboveIsRide
        ? "ride"
        : "fade";
    const headC = headSide === "ride" ? RIDE : headSide === "fade" ? FADE : CHROME;
    const voided = inp.status === "void";
    const dim = voided ? 0.45 : 1;
    const pulse = v.reduced ? 0 : 0.5 + 0.5 * Math.sin(this.pulseT * 3.2);

    // ---- zones: the side of the target each outcome needs, tinted
    const aboveLead = headSide != null && (headSide === "ride") === aboveIsRide;
    let g = ctx.createLinearGradient(0, yTc, 0, 0);
    g.addColorStop(0, rgba(aboveC, (aboveLead ? 0.17 : 0.07) * dim));
    g.addColorStop(1, rgba(aboveC, 0));
    ctx.fillStyle = g;
    if (yTc > 0) ctx.fillRect(0, 0, W, yTc);
    g = ctx.createLinearGradient(0, yTc, 0, H);
    g.addColorStop(0, rgba(belowC, (!aboveLead && headSide ? 0.17 : 0.07) * dim));
    g.addColorStop(1, rgba(belowC, 0));
    ctx.fillStyle = g;
    if (yTc < H) ctx.fillRect(0, yTc, W, H - yTc);

    // ---- grid (full only)
    const monoFont = (size: number, weight = 500) => `${weight} ${size}px ${this.fonts.mono}`;
    const labelFont = (size: number) => `600 ${size}px ${this.fonts.sans}`;
    if (!card) {
      const step = niceStep(y1 - y0, 4);
      ctx.font = monoFont(10);
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      for (let p = Math.ceil(y0 / step) * step; p <= y1; p += step) {
        const y = yOf(p);
        if (y < py - 2 || y > py + ph + 2) continue;
        ctx.fillStyle = "rgba(255,255,255,0.045)";
        ctx.fillRect(px, Math.round(y) + 0.5, pw, 1);
        if (Math.abs(y - yT) > 16 && (!hasHead || Math.abs(y - yOf(this.headP)) > 16)) {
          ctx.fillStyle = "rgba(139,145,155,0.55)";
          ctx.fillText(fmt(p), W - 6, y);
        }
      }
    }

    // ---- time markers
    ctx.textBaseline = "top";
    const vline = (t: number, alpha: number, dashArr: number[], label: string | null) => {
      const x = xOf(t);
      if (x < px + 2 || x > px + pw + 1) return;
      ctx.save();
      ctx.setLineDash(dashArr);
      ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, 4);
      ctx.lineTo(Math.round(x) + 0.5, H - 4);
      ctx.stroke();
      ctx.restore();
      if (label && !card) {
        ctx.font = labelFont(9);
        ctx.textAlign = "right";
        ctx.fillStyle = `rgba(139,145,155,${Math.min(0.85, alpha * 3)})`;
        this.spaced(ctx, label, x - 5, 6, 1.1);
      }
    };
    vline(close, 0.1, [2, 4], "BETS CLOSE");
    const finaleGlow = this.finaleOn ? 0.4 + this.beat * 0.35 : 0;
    if (finaleGlow > 0) {
      const ex = Math.round(xOf(expiry)) + 0.5;
      if (ex > px && ex < px + pw + 1) {
        ctx.strokeStyle = `rgba(255,255,255,${0.07 + this.beat * 0.12})`;
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(ex, 4);
        ctx.lineTo(ex, H - 4);
        ctx.stroke();
      }
    }
    vline(expiry, 0.22 + finaleGlow, [], "EXPIRY");

    // ---- price path (real points only) + head
    const tLimit = open ? v.nowT : expiry;
    const startI = Math.max(0, lastAtOrBefore(points, x0 - (x1 - x0) * 0.02));
    let n = 0;
    const need = points.length - startI + 2;
    if (this.xs.length < need) {
      const cap = Math.max(need, this.xs.length * 2);
      this.xs = new Float64Array(cap);
      this.ys = new Float64Array(cap);
      this.ms = new Float64Array(cap);
    }
    const xs = this.xs;
    const ys = this.ys;
    let lastKeptY = NaN;
    for (let i = startI; i < points.length; i++) {
      const [t, p] = points[i];
      if (t > tLimit) break;
      const x = xOf(t);
      const y = yOf(p);
      if (n > 0 && x - xs[n - 1] < 0.8) {
        // Same pixel column: keep only clear extremes.
        if (Math.abs(y - lastKeptY) < 1.5) continue;
        if (x <= xs[n - 1]) {
          ys[n - 1] = y;
          lastKeptY = y;
          continue;
        }
      }
      xs[n] = x;
      ys[n] = y;
      lastKeptY = y;
      n++;
    }
    let hx = NaN;
    let hy = NaN;
    if (hasHead) {
      hx = xOf(open ? v.nowT : expiry);
      hy = yOf(this.headP);
      if (n > 0 && hx <= xs[n - 1] + 0.5) {
        ys[n - 1] = hy;
        hx = xs[n - 1];
      } else {
        xs[n] = hx;
        ys[n] = hy;
        n++;
      }
    }

    if (n >= 2) {
      this.monotone(n);
      const tFrac = clamp(yTc / H, 0.0005, 0.9995);
      // area between path and target
      ctx.beginPath();
      this.tracePath(ctx, n);
      ctx.lineTo(xs[n - 1], yTc);
      ctx.lineTo(xs[0], yTc);
      ctx.closePath();
      const ag = ctx.createLinearGradient(0, 0, 0, H);
      ag.addColorStop(0, rgba(aboveC, 0.26 * dim));
      ag.addColorStop(tFrac, rgba(aboveC, 0.015 * dim));
      ag.addColorStop(tFrac, rgba(belowC, 0.015 * dim));
      ag.addColorStop(1, rgba(belowC, 0.26 * dim));
      ctx.fillStyle = ag;
      ctx.fill();

      // line: colored by which side of the target it sits
      const lg = ctx.createLinearGradient(0, 0, 0, H);
      lg.addColorStop(0, rgba(aboveC, dim));
      lg.addColorStop(tFrac, rgba(aboveC, dim));
      lg.addColorStop(tFrac, rgba(belowC, dim));
      lg.addColorStop(1, rgba(belowC, dim));
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      this.tracePath(ctx, n);
      ctx.strokeStyle = lg;
      ctx.globalAlpha = 0.2;
      ctx.lineWidth = card ? 5 : 6;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = card ? 1.6 : 2;
      ctx.stroke();
    }

    // Older history melts into the left edge.
    ctx.globalCompositeOperation = "destination-out";
    const fw = Math.min(70, W * 0.16);
    const fg = ctx.createLinearGradient(0, 0, fw, 0);
    fg.addColorStop(0, "rgba(0,0,0,1)");
    fg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = fg;
    ctx.fillRect(0, 0, fw, H);
    ctx.globalCompositeOperation = "source-over";

    // ---- zone labels
    ctx.font = labelFont(card ? 8.5 : 9.5);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    const aboveLabel = aboveIsRide ? "RIDE" : "FADE";
    const belowLabel = aboveIsRide ? "FADE" : "RIDE";
    if (yT - 8 > 12) {
      ctx.fillStyle = rgba(aboveC, 0.6 * dim);
      this.spaced(ctx, aboveLabel, 10, yT - 8, 1.4);
    }
    if (yT + 18 < H - 2) {
      ctx.fillStyle = rgba(belowC, 0.6 * dim);
      this.spaced(ctx, belowLabel, 10, yT + 17, 1.4);
    }

    // ---- target line
    if (yT > -4 && yT < H + 4) {
      if (!v.reduced) this.dash = (this.dash + v.dt * 14) % 1000;
      if (this.finaleOn) {
        ctx.fillStyle = `rgba(255,255,255,${0.05 + this.beat * 0.1})`;
        ctx.fillRect(px, yT - 3, pw, 6);
      }
      ctx.save();
      ctx.setLineDash([5, 5]);
      ctx.lineDashOffset = -this.dash;
      ctx.strokeStyle = rgba(CHROME, this.finaleOn ? 0.95 : 0.6);
      ctx.lineWidth = this.finaleOn ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(px, Math.round(yT) + 0.5);
      ctx.lineTo(px + pw, Math.round(yT) + 0.5);
      ctx.stroke();
      ctx.restore();
    }

    // ---- head
    if (hasHead && Number.isFinite(hx) && open) {
      if (!card) {
        ctx.save();
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle = rgba(headC, 0.35);
        ctx.beginPath();
        ctx.moveTo(hx + 8, Math.round(hy) + 0.5);
        ctx.lineTo(px + pw, Math.round(hy) + 0.5);
        ctx.stroke();
        ctx.restore();
      }
      const glowR = (card ? 14 : 18) + pulse * 4 + this.beat * 14;
      const hg = ctx.createRadialGradient(hx, hy, 0, hx, hy, glowR);
      hg.addColorStop(0, rgba(headC, 0.55));
      hg.addColorStop(0.35, rgba(headC, 0.18));
      hg.addColorStop(1, rgba(headC, 0));
      ctx.fillStyle = hg;
      ctx.fillRect(hx - glowR, hy - glowR, glowR * 2, glowR * 2);
      if (this.ripple < 1) {
        const k = 1 - Math.pow(1 - this.ripple, 3);
        ctx.strokeStyle = rgba(headC, (1 - this.ripple) * 0.6);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(hx, hy, 5 + k * 22, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = rgba(INK, 1);
      ctx.beginPath();
      ctx.arc(hx, hy, card ? 4.5 : 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = rgba(headC, 1);
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = rgba(WHITE, 1);
      ctx.beginPath();
      ctx.arc(hx, hy, card ? 2 : 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // ---- settle marker
    let settleY = NaN;
    if (inp.status === "settled") {
      const sp = inp.settlePrice ?? (hasHead ? this.headP : NaN);
      if (Number.isFinite(sp)) {
        const sx = xOf(expiry);
        settleY = yOf(sp);
        const sc = inp.outcome === "ride" ? RIDE : inp.outcome === "fade" ? FADE : CHROME;
        const intro = v.settleLive ? clamp(v.sinceSettle / 0.5, 0, 1) : 1;
        const pop = v.reduced ? 1 : 1 + Math.sin(intro * Math.PI) * 0.6;
        ctx.strokeStyle = rgba(sc, 0.55);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(sx) + 0.5, 4);
        ctx.lineTo(Math.round(sx) + 0.5, H - 4);
        ctx.stroke();
        const sg = ctx.createRadialGradient(sx, settleY, 0, sx, settleY, 26 * pop);
        sg.addColorStop(0, rgba(sc, 0.6));
        sg.addColorStop(1, rgba(sc, 0));
        ctx.fillStyle = sg;
        ctx.fillRect(sx - 30 * pop, settleY - 30 * pop, 60 * pop, 60 * pop);
        if (v.settleLive && v.sinceSettle < 1.2 && !v.reduced) {
          const k = v.sinceSettle / 1.2;
          ctx.strokeStyle = rgba(sc, (1 - k) * 0.8);
          ctx.lineWidth = 2 * (1 - k) + 0.5;
          ctx.beginPath();
          ctx.arc(sx, settleY, 8 + (1 - Math.pow(1 - k, 3)) * 60, 0, Math.PI * 2);
          ctx.stroke();
        }
        const d = (card ? 5 : 6.5) * pop;
        ctx.beginPath();
        ctx.moveTo(sx, settleY - d);
        ctx.lineTo(sx + d, settleY);
        ctx.lineTo(sx, settleY + d);
        ctx.lineTo(sx - d, settleY);
        ctx.closePath();
        ctx.fillStyle = rgba(sc, 1);
        ctx.fill();
        ctx.strokeStyle = rgba(WHITE, 0.9);
        ctx.lineWidth = 1.2;
        ctx.stroke();
        if (!card) this.tag(ctx, "SETTLED", fmt(sp), settleY, sc, monoFont(10.5, 600), labelFont(8), W, H);
      }
    }

    // ---- right-gutter tags
    const tagH = card ? 16 : 18;
    if (yT > -tagH && yT < H + tagH) {
      const tText = fmt(target);
      if (card) {
        const font = monoFont(9.5, 600);
        const tw = this.width(tText, font) + 10;
        this.pill(ctx, W - tw - 5, clamp(yT, tagH / 2 + 2, H - tagH / 2 - 2), tw, tagH, tText, font, CHROME, INK, 0.92);
      } else {
        this.tag(ctx, null, tText, yT, CHROME, monoFont(10.5, 600), labelFont(8), W, H);
      }
    }
    if (!card && hasHead && open && Number.isFinite(hy)) {
      let y = hy;
      if (Math.abs(y - yT) < tagH + 2) y = yT + (y <= yT ? -(tagH + 2) : tagH + 2);
      if (Number.isFinite(settleY) && Math.abs(y - settleY) < tagH + 2) y = settleY - (tagH + 2);
      this.tag(ctx, null, fmtPrice(this.headP), y, headC, monoFont(10.5, 600), labelFont(8), W, H, headSide === "fade");
    }

    // ---- waiting for the first real tick: a scan pulse along the target line
    if (!hasHead && !v.reduced && yT > 0 && yT < H) {
      const sx = ((v.now / 1000) * 0.45 % 1.4 - 0.2) * pw;
      const sg = ctx.createLinearGradient(sx - 60, 0, sx + 60, 0);
      sg.addColorStop(0, "rgba(255,255,255,0)");
      sg.addColorStop(0.5, "rgba(255,255,255,0.5)");
      sg.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = sg;
      ctx.fillRect(sx - 60, yT - 1, 120, 2);
    }

    // ---- lead flip: sparks where the line crosses (with a dead band so jitter on the
    // target doesn't machine-gun them)
    const band = Math.max(Math.abs(target) * 0.00002, (y1 - y0) * 0.02);
    const decisive = hasHead && Math.abs(this.headP - target) > band;
    if (open && decisive && headSide && this.lead && headSide !== this.lead && this.strong && !v.reduced) {
      if (v.now - this.lastFlip > (this.finaleOn ? 900 : card ? 2600 : 1600)) {
        this.lastFlip = v.now;
        const r = this.canvas.getBoundingClientRect();
        const sx = r.left + (hx / W) * r.width;
        const sy = r.top + (yT / H) * r.height;
        fx.sparks({ x: sx, y: sy, tone: headSide, power: this.finaleOn ? 2 : 1 });
        if (this.finaleOn) fx.shake(1);
      }
    }
    if (headSide && (decisive || !this.lead) && headSide !== this.lead) {
      this.lead = headSide;
      this.canvas.dataset.lead = headSide;
    }
  }

  /** Letter-spaced label (canvas letterSpacing where supported). */
  private spaced(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, spacing: number) {
    const c = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
    if ("letterSpacing" in c) {
      c.letterSpacing = `${spacing}px`;
      ctx.fillText(text, x, y);
      c.letterSpacing = "0px";
    } else ctx.fillText(text, x, y);
  }

  private pill(
    ctx: CanvasRenderingContext2D,
    x: number,
    yMid: number,
    w: number,
    h: number,
    text: string,
    font: string,
    bg: RGB,
    fg: RGB,
    alpha = 1,
  ) {
    const y = yMid - h / 2;
    const r = Math.min(6, h / 2);
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = rgba(bg, alpha);
    ctx.fill();
    ctx.font = font;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = rgba(fg, 1);
    ctx.fillText(text, x + w / 2, yMid + 0.5);
  }

  /** Price tag in the right gutter, notched toward the line. */
  private tag(
    ctx: CanvasRenderingContext2D,
    label: string | null,
    text: string,
    y: number,
    bg: RGB,
    font: string,
    lFont: string,
    W: number,
    H: number,
    lightText = false,
  ) {
    const h = 18;
    const w = Math.min(62, Math.max(this.width(text, font) + 12, 40));
    const x = W - w - 2;
    const yc = clamp(y, h / 2 + 1, H - h / 2 - 1);
    ctx.beginPath();
    ctx.moveTo(x - 5, yc);
    ctx.lineTo(x, yc - 4);
    ctx.lineTo(x, yc + 4);
    ctx.closePath();
    ctx.fillStyle = rgba(bg, 1);
    ctx.fill();
    this.pill(ctx, x, yc, w, h, text, font, bg, lightText ? WHITE : INK);
    if (label) {
      ctx.font = lFont;
      ctx.textAlign = "right";
      ctx.textBaseline = "bottom";
      ctx.fillStyle = rgba(bg, 0.85);
      this.spaced(ctx, label, W - 4, yc - h / 2 - 2, 1);
    }
  }

  /** Fritsch-Carlson monotone tangents for xs/ys[0..n). */
  private monotone(n: number) {
    const { xs, ys, ms } = this;
    for (let i = 0; i < n; i++) {
      if (i === 0 || i === n - 1) {
        const j = i === 0 ? 1 : n - 1;
        ms[i] = (ys[j] - ys[j - 1]) / Math.max(1e-6, xs[j] - xs[j - 1]);
        continue;
      }
      const d0 = (ys[i] - ys[i - 1]) / Math.max(1e-6, xs[i] - xs[i - 1]);
      const d1 = (ys[i + 1] - ys[i]) / Math.max(1e-6, xs[i + 1] - xs[i]);
      ms[i] = d0 * d1 <= 0 ? 0 : (2 * d0 * d1) / (d0 + d1);
    }
  }

  private tracePath(ctx: CanvasRenderingContext2D, n: number) {
    const { xs, ys, ms } = this;
    ctx.moveTo(xs[0], ys[0]);
    for (let i = 0; i < n - 1; i++) {
      const dx = (xs[i + 1] - xs[i]) / 3;
      ctx.bezierCurveTo(xs[i] + dx, ys[i] + ms[i] * dx, xs[i + 1] - dx, ys[i + 1] - ms[i + 1] * dx, xs[i + 1], ys[i + 1]);
    }
  }
}
