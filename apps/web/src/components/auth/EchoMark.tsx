"use client";

import { useEffect, useId, useRef } from "react";
import wordmark from "@/components/brand/wordmark.json";
import { cn, echoColor } from "@/lib/cn";

const { x1, y1, x2, y2 } = wordmark.bounds;
const W = x2 - x1;
const H = y2 - y1;
const CX = (x1 + x2) / 2;
const CY = (y1 + y2) / 2;
const PAD_X = 78;
const PAD_Y = 64;
const VIEWBOX = `${x1 - PAD_X} ${y1 - PAD_Y} ${W + PAD_X * 2} ${H + PAD_Y * 2}`;
export const ECHO_MARK_ASPECT = (W + PAD_X * 2) / (H + PAD_Y * 2);

/** The hero's spiral (up-right, over the top, round to the left), opened up for a small header. */
const N = 8;
const START = 0.62;
const TURNS = 0.6;
const RADIUS = 0.29;
const Y_AMP = 0.6;
const TWIST = 16;
const SHRINK = 0.2;
const BASE_SPEED = 1.1; // echoes emitted per second at rest
const BURST_SPEED = 10;

function smooth(e0: number, e1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function place(el: SVGPathElement, t: number, u: number, spin: number) {
  const tt = t * u;
  const ang = START + tt * TURNS * Math.PI * 2 + spin;
  const r = tt * RADIUS * W;
  const dx = Math.cos(ang) * r;
  const dy = -Math.sin(ang) * r * Y_AMP;
  const s = 1 - tt * SHRINK;
  el.setAttribute(
    "transform",
    `translate(${(CX + dx).toFixed(2)} ${(CY + dy).toFixed(2)}) rotate(${(-tt * TWIST).toFixed(2)}) scale(${s.toFixed(4)}) translate(${-CX} ${-CY})`,
  );
  el.setAttribute("stroke", echoColor(Math.min(1, tt * 1.15)));
  el.setAttribute("stroke-opacity", (smooth(0.0, 0.1, t) * Math.pow(1 - t, 0.9) * u).toFixed(3));
}

/**
 * Chrome FADE wordmark with outline echoes streaming out behind it, lime → crimson.
 * Opens with a burst (the trail unfurls fast, then settles into a slow drift).
 * Change `burstKey` to fire another burst. Reduced motion: a still trail.
 */
export function EchoMark({ burstKey = 0, reduce = false, className }: { burstKey?: number; reduce?: boolean; className?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const echoes = useRef<(SVGPathElement | null)[]>([]);
  const sim = useRef({ flow: 0, speed: BURST_SPEED, unfurl: 0, time: 0 });

  // A new burst: speed the stream back up (the rAF loop eases it down again).
  useEffect(() => {
    if (burstKey) sim.current.speed = BURST_SPEED * 1.15;
  }, [burstKey]);

  useEffect(() => {
    const els = echoes.current;
    if (reduce) {
      els.forEach((el, i) => el && place(el, (i + 1) / (N + 1), 1, 0));
      return;
    }
    const s = sim.current;
    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      s.time += dt;
      s.speed += (BASE_SPEED - s.speed) * (1 - Math.exp(-dt * 1.9));
      s.flow += dt * s.speed;
      s.unfurl = Math.min(1, s.unfurl + dt / 1.05);
      const u = 1 - Math.pow(1 - s.unfurl, 4);
      const spin = Math.sin(s.time * 0.45) * 0.22;
      for (let i = 0; i < N; i++) {
        const el = els[i];
        if (!el) continue;
        const t = ((((i + s.flow) % N) + N) % N) / N;
        place(el, t, u, spin);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [reduce]);

  return (
    <svg viewBox={VIEWBOX} className={cn("block overflow-visible", className)} role="img" aria-label="FADE">
      <defs>
        <linearGradient id={`${uid}-chrome`} x1="0" y1={y1} x2="0" y2={y2} gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.34" stopColor="#e4e7ec" />
          <stop offset="0.5" stopColor="#9da3ac" />
          <stop offset="0.54" stopColor="#c9ced5" />
          <stop offset="0.8" stopColor="#f5f6f8" />
          <stop offset="1" stopColor="#a7adb6" />
        </linearGradient>
        <linearGradient id={`${uid}-rim`} x1={x1} y1="0" x2={x2} y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#b8ff2c" />
          <stop offset="1" stopColor="#ff2e5b" />
        </linearGradient>
        <linearGradient id={`${uid}-sheen`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0.85" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={`${uid}-glow`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.09" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <clipPath id={`${uid}-clip`}>
          <path d={wordmark.d} />
        </clipPath>
      </defs>

      <ellipse cx={CX} cy={CY + 4} rx={W * 0.62} ry={H * 1.05} fill={`url(#${uid}-glow)`} />

      <g fill="none">
        {Array.from({ length: N }, (_, i) => (
          <path
            key={i}
            ref={(el) => {
              echoes.current[i] = el;
            }}
            d={wordmark.d}
            strokeWidth={1.2}
            strokeOpacity={0}
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
          />
        ))}
      </g>

      <path d={wordmark.d} fill={`url(#${uid}-chrome)`} stroke={`url(#${uid}-rim)`} strokeWidth={0.7} strokeOpacity={0.7} />
      {!reduce && (
        <g clipPath={`url(#${uid}-clip)`}>
          <rect className="fa-sheen" x={x1} y={y1 - 10} width={W * 0.28} height={H + 20} fill={`url(#${uid}-sheen)`} opacity={0.55} />
        </g>
      )}
    </svg>
  );
}
