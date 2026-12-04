"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";
import { ChartEngine } from "@/lib/fx/chart";
import { usePriceSeries, type PriceSeries } from "@/lib/fx/price";
import type { Asset, DirectionName, SideName, StatusName } from "@/lib/types";

export type TimeLike = string | number | Date;

export interface PriceChartProps {
  asset: Asset;
  target: number;
  direction: DirectionName;
  /** ISO string, Date, unix ms or unix s. */
  createdAt: TimeLike;
  closeAt: TimeLike;
  expiryAt: TimeLike;
  status: StatusName;
  outcome?: SideName | null;
  settlePrice?: number | null;
  variant?: "card" | "full";
  /** Merged with the defaults. Size it here (h-*, inset-0, flex-1…); without a height class it is 300px (full) / 160px (card). No positioning class needed. */
  className?: string;
  /** Last-10s finale while at least half on screen: slow-mo, heartbeat, 3-2-1, target lock. Default true. */
  finale?: boolean;
  /** Bring your own series instead of the built-in usePriceSeries subscription. */
  series?: PriceSeries;
}

/** ISO string, Date, unix ms or unix s -> unix seconds. */
export function toUnixSec(t: TimeLike): number {
  if (t instanceof Date) return t.getTime() / 1000;
  if (typeof t === "number") return t > 1e12 ? t / 1000 : t;
  const n = Date.parse(t);
  return Number.isFinite(n) ? n / 1000 : NaN;
}

/** Cards backfill only recent history (finer points); full charts take the whole battle. */
const CARD_LOOKBACK = 45 * 60;

const SIZED = /(^|\s)(h-|size-|inset-|min-h-|flex-1|aspect-)/;

/**
 * Live battle chart: canvas 2D, DPR-aware, rAF only while on screen. Target line with
 * the RIDE and FADE sides tinted, glowing "now" head, auto-zoom toward the target as
 * expiry nears, last-10s slow-mo finale, settle freeze with a marker at settlePrice.
 */
export function PriceChart({
  asset,
  target,
  direction,
  createdAt,
  closeAt,
  expiryAt,
  status,
  outcome = null,
  settlePrice = null,
  variant = "card",
  className,
  finale = true,
  series: own,
}: PriceChartProps) {
  const created = toUnixSec(createdAt);
  const close = toUnixSec(closeAt);
  const expiry = toUnixSec(expiryAt);
  const open = status === "open";
  const fetched = usePriceSeries(asset, created, {
    enabled: !own,
    lookbackSec: variant === "card" && open ? CARD_LOOKBACK : undefined,
    toUnixSec: open ? null : expiry + 120,
  });
  const data = own ?? fetched;

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const digitsRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<ChartEngine | null>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const engine = new ChartEngine(canvas, digitsRef.current);
    engineRef.current = engine;
    let inView = false;
    let ratio = 0;
    const sync = () => {
      const shown = document.visibilityState === "visible";
      engine.setVisible(inView && shown, inView && shown && ratio >= 0.5);
    };
    const io = new IntersectionObserver(
      (entries) => {
        const e = entries[entries.length - 1];
        inView = e.isIntersecting;
        ratio = e.intersectionRatio;
        sync();
      },
      { threshold: [0, 0.5, 1] },
    );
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

  // Latest props/data into the engine after every commit (no re-render of the canvas).
  useEffect(() => {
    engineRef.current?.setInput({
      points: data.points,
      last: data.last,
      target,
      direction,
      created,
      close,
      expiry,
      status,
      outcome,
      settlePrice,
      variant,
      finale,
    });
  });

  // The caller's className merges with the defaults. Layers stack in an inner grid, so the
  // wrapper needs no positioning class: `absolute inset-0` and in-flow `h-[240px]` both work.
  const sized = !!className && SIZED.test(className);

  return (
    <div
      ref={wrapRef}
      className={cn(
        "isolate block select-none",
        !sized && (variant === "full" ? "h-[300px] w-full" : "h-[160px] w-full"),
        className,
      )}
      style={{ containerType: "size" }}
    >
      <div className="grid h-full w-full grid-cols-1 grid-rows-1">
        <div
          ref={digitsRef}
          aria-hidden
          className="type-display pointer-events-none flex min-h-0 min-w-0 items-center justify-center leading-none opacity-0 transition-opacity duration-500 [grid-area:1/1]"
          style={{
            fontSize: variant === "full" ? "min(78cqh, 52cqw)" : "min(66cqh, 44cqw)",
            color: "rgb(255 255 255 / 0.05)",
            WebkitTextStroke: "1.5px rgb(255 255 255 / 0.2)",
          }}
        />
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`${asset} price vs target`}
          className="block h-full min-h-0 w-full min-w-0 [grid-area:1/1]"
        />
      </div>
    </div>
  );
}
