"use client";

import { useEffect, useRef } from "react";
import { prefersReducedMotion } from "@/lib/fx";
import type { ChartPoint } from "@/lib/reels/types";

const RIDE = [184, 255, 44] as const;
const FADE = [255, 46, 91] as const;
const INK = [7, 8, 10] as const;
type RGB = readonly [number, number, number];
const rgba = (c: RGB, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

interface Ember {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  ttl: number;
  r: number;
}

/**
 * A market's Kalshi YES-price history as the reel background: glowing line, lime above
 * 50¢ (YES favored) and crimson below, the live price as the head. While `active`, a few
 * embers drift off the head (off under reduced motion). No pulse.
 */
export function OddsChart({
  points,
  live,
  active,
  className,
}: {
  points: ChartPoint[] | null;
  /** Live YES price in cents; becomes the last point. */
  live: number | null;
  active: boolean;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const state = useRef({ points, live, active, head: live ?? NaN, embers: [] as Ember[], last: 0 });
  const kickRef = useRef<() => void>(() => {});

  useEffect(() => {
    state.current.points = points;
    state.current.live = live;
    state.current.active = active;
    kickRef.current();
  }, [points, live, active]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let raf = 0;
    let W = 0;
    let H = 0;
    let dpr = 1;
    const reduced = prefersReducedMotion();

    const resize = () => {
      // Layout size, never getBoundingClientRect(): a reel waiting in the 3D stack is scaled and
      // tilted, and a canvas sized from that box is stretched once it slides in (blocky, doubled line).
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = Math.max(1, canvas.clientWidth);
      H = Math.max(1, canvas.clientHeight);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    };

    const draw = (now: number) => {
      const s = state.current;
      const dt = s.last ? Math.min(0.05, (now - s.last) / 1000) : 0;
      s.last = now;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const nowSec = Date.now() / 1000;
      // History up to an hour ago (the current candle is still forming), then the live head now.
      const src = (s.points ?? []).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[0] < nowSec - 1800);
      const target = s.live ?? (src.length ? src[src.length - 1][1] : 50);
      if (!Number.isFinite(s.head)) s.head = target;
      s.head = reduced || !dt ? target : s.head + (target - s.head) * (1 - Math.exp(-dt * 6));
      const pts: ChartPoint[] = src.length > 1 ? [...src, [nowSec, s.head]] : [[nowSec - 7 * 86400, s.head], [nowSec, s.head]];

      // ---- scales: the line lives in the middle band, under the hook and above the dock
      let lo = Infinity;
      let hi = -Infinity;
      for (const [, v] of pts) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      const span = Math.max(16, (hi - lo) * 1.5);
      const mid = (hi + lo) / 2;
      lo = clamp(mid - span / 2, 0, 100 - span);
      hi = Math.min(100, lo + span);
      const top = H * 0.24;
      const bot = H * 0.74;
      const t0 = pts[0][0];
      const t1 = pts[pts.length - 1][0];
      const left = 0;
      const right = W * 0.86;
      const xOf = (t: number) => left + ((t - t0) / Math.max(1, t1 - t0)) * (right - left);
      const yOf = (v: number) => bot - ((v - lo) / Math.max(1, hi - lo)) * (bot - top);
      const y50 = yOf(50);
      const frac50 = clamp(y50 / H, 0.0005, 0.9995);

      // ---- faint grid: 25 / 50 / 75
      ctx.lineWidth = 1;
      for (const g of [25, 50, 75]) {
        if (g < lo || g > hi) continue;
        const y = Math.round(yOf(g)) + 0.5;
        ctx.strokeStyle = g === 50 ? "rgba(255,255,255,0.10)" : "rgba(255,255,255,0.045)";
        ctx.setLineDash(g === 50 ? [3, 5] : []);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      const trace = () => {
        ctx.beginPath();
        pts.forEach(([t, v], i) => (i ? ctx.lineTo(xOf(t), yOf(v)) : ctx.moveTo(xOf(t), yOf(v))));
      };
      const split = (alphaAbove: number, alphaBelow: number) => {
        const g = ctx.createLinearGradient(0, 0, 0, H);
        g.addColorStop(0, rgba(RIDE, alphaAbove));
        g.addColorStop(frac50, rgba(RIDE, alphaAbove));
        g.addColorStop(frac50, rgba(FADE, alphaBelow));
        g.addColorStop(1, rgba(FADE, alphaBelow));
        return g;
      };

      // ---- area down to the floor, tinted by side
      trace();
      ctx.lineTo(xOf(t1), H);
      ctx.lineTo(xOf(t0), H);
      ctx.closePath();
      const ag = ctx.createLinearGradient(0, top, 0, H);
      const headC: RGB = s.head >= 50 ? RIDE : FADE;
      ag.addColorStop(0, rgba(headC, 0.16));
      ag.addColorStop(1, rgba(headC, 0));
      ctx.fillStyle = ag;
      ctx.fill();

      // ---- line: wide glow + crisp core
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      trace();
      ctx.strokeStyle = split(0.22, 0.22);
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.strokeStyle = split(1, 1);
      ctx.lineWidth = 2;
      ctx.stroke();

      // older history melts into the left edge
      ctx.globalCompositeOperation = "destination-out";
      const fw = Math.min(90, W * 0.2);
      const fg = ctx.createLinearGradient(0, 0, fw, 0);
      fg.addColorStop(0, "rgba(0,0,0,1)");
      fg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = fg;
      ctx.fillRect(0, 0, fw, H);
      ctx.globalCompositeOperation = "source-over";

      // ---- head
      const hx = xOf(t1);
      const hy = yOf(s.head);
      const glow = ctx.createRadialGradient(hx, hy, 0, hx, hy, 34);
      glow.addColorStop(0, rgba(headC, 0.55));
      glow.addColorStop(1, rgba(headC, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(hx - 34, hy - 34, 68, 68);
      ctx.fillStyle = rgba(INK, 1);
      ctx.beginPath();
      ctx.arc(hx, hy, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = rgba(headC, 1);
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(hx, hy, 2.3, 0, Math.PI * 2);
      ctx.fill();

      // ---- embers off the head (arcade sparks), active reel only
      if (s.active && !reduced && dt) {
        if (s.embers.length < 22 && Math.random() < dt * 14) {
          s.embers.push({ x: hx, y: hy, vx: -(12 + Math.random() * 34), vy: -(8 + Math.random() * 26), life: 0, ttl: 0.9 + Math.random() * 1.1, r: 0.6 + Math.random() * 1.3 });
        }
      }
      if (s.embers.length) {
        ctx.globalCompositeOperation = "lighter";
        s.embers = s.embers.filter((e) => {
          e.life += dt;
          e.x += e.vx * dt;
          e.y += e.vy * dt;
          e.vy += 6 * dt;
          const k = e.life / e.ttl;
          if (k >= 1) return false;
          ctx.fillStyle = rgba(headC, (1 - k) * 0.85);
          ctx.beginPath();
          ctx.arc(e.x, e.y, e.r * (1 - k * 0.5), 0, Math.PI * 2);
          ctx.fill();
          return true;
        });
        ctx.globalCompositeOperation = "source-over";
      }

      const settling = Math.abs(s.head - target) > 0.05;
      if (s.active || settling || s.embers.length) raf = requestAnimationFrame(draw);
      else {
        raf = 0;
        s.last = 0;
      }
    };

    const kick = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };
    kickRef.current = kick;
    resize();
    kick();
    const ro = new ResizeObserver(() => {
      resize();
      kick();
    });
    ro.observe(canvas);
    return () => {
      kickRef.current = () => {};
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  return <canvas ref={canvasRef} aria-hidden className={className} />;
}
