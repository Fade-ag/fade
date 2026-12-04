"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";
import { fx, prefersReducedMotion } from "@/lib/fx";
import { play } from "@/lib/hooks/sound";
import { ValueChartEngine, type Pt } from "./chart-engine";

/**
 * Full-bleed arcade line for net worth (or a watched price). Canvas 2D, DPR-aware, rAF only
 * while on screen. Scrubbing reports the point under the finger; a >= 0.5% tick fires gold sparks.
 */
export function ValueChart({
  points,
  windowSecs,
  unit = "usd",
  onScrub,
  className,
}: {
  points: readonly Pt[];
  windowSecs: number | null;
  unit?: "usd" | "price";
  onScrub?: (p: Pt | null) => void;
  className?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<ValueChartEngine | null>(null);
  const scrubRef = useRef(onScrub);

  useEffect(() => {
    scrubRef.current = onScrub;
  }, [onScrub]);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const engine = new ValueChartEngine(canvas, {
      onScrub: (p) => scrubRef.current?.(p),
      onBigMove: (up, x, y) => {
        if (!up) return;
        fx.sparks({ x, y, tone: "gold", power: 1 });
        play("pop");
      },
    });
    engineRef.current = engine;
    let inView = false;
    const sync = () => engine.setVisible(inView && document.visibilityState === "visible");
    const io = new IntersectionObserver((entries) => {
      inView = entries[entries.length - 1]!.isIntersecting;
      sync();
    });
    io.observe(wrap);
    const ro = new ResizeObserver(() => engine.resize(wrap.clientWidth, wrap.clientHeight));
    ro.observe(wrap);
    document.addEventListener("visibilitychange", sync);
    return () => {
      io.disconnect();
      ro.disconnect();
      document.removeEventListener("visibilitychange", sync);
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setInput({ points, windowSecs, unit, reduced: prefersReducedMotion() });
  }, [points, windowSecs, unit]);

  return (
    <div ref={wrapRef} className={cn("relative h-[220px] w-full touch-pan-y select-none", className)}>
      <canvas ref={canvasRef} aria-hidden className="absolute inset-0 block" />
    </div>
  );
}
