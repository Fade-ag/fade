"use client";

import dynamic from "next/dynamic";
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import wordmark from "@/components/brand/wordmark.json";
import { WORDMARK_ASPECT, WORDMARK_VIEWBOX } from "@/components/brand/Wordmark";
import { cn, echoColor } from "@/lib/cn";

const HeroCanvas = dynamic(() => import("./HeroCanvas"), { ssr: false });

const { x1, y1, x2, y2 } = wordmark.bounds;
const CX = (x1 + x2) / 2;
const CY = (y1 + y2) / 2;
const WIDTH = x2 - x1;

type Mode = "poster" | "still" | "live";

/**
 * Hero centerpiece. The chrome wordmark poster is server-rendered (first paint);
 * the WebGL scene loads after hydration and fades in on top, lined up with it.
 * Reduced motion, Save-Data or no WebGL2 keep a still version with static echoes.
 */
export function HeroStage() {
  const anchor = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>("poster");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const decide = () => {
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
      const webgl2 = typeof WebGL2RenderingContext !== "undefined";
      setMode(reduced || saveData || !webgl2 ? "still" : "live");
    };
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(decide, { timeout: 700 });
      return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(decide, 120);
    return () => clearTimeout(id);
  }, []);

  return (
    <div aria-hidden className="absolute inset-0">
      <div
        ref={anchor}
        className="absolute left-1/2 top-[45%] w-[min(60vw,104vh)] -translate-x-1/2 -translate-y-1/2 max-md:top-[41%] max-md:w-[86vw]"
        style={{ aspectRatio: WORDMARK_ASPECT }}
      >
        <svg viewBox={WORDMARK_VIEWBOX} className="h-full w-full overflow-visible">
          <defs>
            <linearGradient id="hero-chrome" x1="0" y1={y1} x2="0" y2={y2} gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#c4c9d0" />
              <stop offset="0.45" stopColor="#959aa2" />
              <stop offset="1" stopColor="#4a4f56" />
            </linearGradient>
            <linearGradient id="hero-rim" x1={x1} y1="0" x2={x2} y2="0" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#b8ff2c" />
              <stop offset="1" stopColor="#ff2e5b" />
            </linearGradient>
          </defs>
          {mode === "still" && <StillEchoes />}
          <path d={wordmark.d} fill="url(#hero-chrome)" stroke="url(#hero-rim)" strokeWidth={0.5} strokeOpacity={0.55} />
        </svg>
      </div>

      {mode === "live" && (
        <CanvasBoundary onError={() => setMode("still")}>
          <div
            className={cn(
              "absolute inset-0 transition-opacity duration-700 ease-out-expo",
              ready ? "opacity-100" : "opacity-0",
            )}
          >
            <HeroCanvas anchor={anchor} onReady={() => setReady(true)} />
          </div>
        </CanvasBoundary>
      )}
    </div>
  );
}

/** Static spiral of outline echoes for the still version (same ramp as the 3D trail). */
function StillEchoes() {
  const n = 9;
  return (
    <g fill="none">
      {Array.from({ length: n }, (_, k) => {
        const i = n - k;
        const t = i / n;
        const ang = 0.7 + t * 0.72 * Math.PI * 2;
        const r = t * 0.17 * WIDTH;
        const dx = Math.cos(ang) * r;
        const dy = -Math.sin(ang) * r * 0.78;
        const s = 1 - t * 0.12;
        return (
          <path
            key={i}
            d={wordmark.d}
            stroke={echoColor(t)}
            strokeOpacity={Math.pow(1 - t, 1.1)}
            strokeWidth={1.6}
            vectorEffect="non-scaling-stroke"
            transform={`translate(${CX + dx} ${CY + dy}) rotate(${-t * 34}) scale(${s}) translate(${-CX} ${-CY})`}
          />
        );
      })}
    </g>
  );
}

/** If WebGL fails at runtime, drop back to the still hero instead of breaking the page. */
class CanvasBoundary extends Component<{ children: ReactNode; onError: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
