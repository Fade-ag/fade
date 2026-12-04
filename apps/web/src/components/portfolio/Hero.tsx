"use client";

import { AnimatePresence, motion } from "motion/react";
import { useCallback, useState, type ReactNode } from "react";
import { Segmented } from "@/components/app/Segmented";
import { Num } from "@/components/ui/Num";
import { cn } from "@/lib/cn";
import { pct, usd } from "@/lib/format";
import { RANGES, type Range } from "@/lib/portfolio/types";
import type { Pt } from "./chart-engine";
import { ValueChart } from "./ValueChart";

const RANGE_OPTIONS = RANGES.map((r) => ({ id: r.id, label: r.label }));

function when(t: number) {
  return new Date(t * 1000)
    .toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })
    .toUpperCase();
}

/**
 * The top of PORTFOLIO: big live number, 24h change, full-bleed arcade chart, range pills.
 * Used for net worth (signed in, holding something) and for a watched ticker (everyone else).
 */
export function Hero({
  label,
  value,
  format,
  change,
  changePct,
  changeLabel,
  points,
  range,
  onRange,
  unit,
  footer,
}: {
  label: ReactNode;
  value: number | null;
  format: "usdCents" | "price";
  change: number | null;
  changePct: number | null;
  changeLabel: string;
  points: readonly Pt[];
  range: Range;
  onRange: (r: Range) => void;
  unit: "usd" | "price";
  footer?: ReactNode;
}) {
  const [scrub, setScrub] = useState<Pt | null>(null);
  const onScrub = useCallback((p: Pt | null) => {
    setScrub((cur) => (cur === p || (cur && p && cur[0] === p[0] && cur[1] === p[1]) ? cur : p));
  }, []);
  const shown = scrub ? scrub[1] : value;
  const up = (change ?? 0) >= 0;
  const windowSecs = range === "all" ? null : (RANGES.find((r) => r.id === range)?.secs ?? 86_400);

  return (
    <section aria-label="Overview" className="relative">
      <div className="flex min-h-5 items-center gap-2">{label}</div>
      <div className="mt-2 min-h-[clamp(40px,11vw,64px)]">
        {shown != null ? (
          <Num
            value={shown}
            format={format}
            animate={!scrub}
            className="block text-[clamp(38px,11vw,64px)] leading-none font-bold tracking-[-0.045em] text-fg [text-shadow:0_0_32px_rgb(255_255_255/0.12)]"
          />
        ) : (
          <span className="block h-[clamp(38px,11vw,64px)] w-56 animate-pulse rounded-xl bg-white/[0.05]" />
        )}
      </div>
      <div className="mt-2.5 flex min-h-5 flex-wrap items-baseline gap-x-2 gap-y-1">
        <AnimatePresence mode="wait" initial={false}>
          {scrub ? (
            <motion.span key="at" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="type-label">
              {when(scrub[0])}
            </motion.span>
          ) : change != null ? (
            <motion.span key="chg" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-wrap items-baseline gap-x-2">
              <span className={cn("num text-[15px] font-semibold", up ? "text-ride" : "text-fade")}>
                {up ? "+" : "-"}
                {usd(Math.abs(change), { cents: true })}
                {changePct != null && ` (${pct(changePct)})`}
              </span>
              <span className="type-label text-[10px]">{changeLabel}</span>
            </motion.span>
          ) : null}
        </AnimatePresence>
      </div>

      <div className="relative -mx-5 mt-3 md:mx-0">
        {points.length ? (
          <ValueChart points={points} windowSecs={windowSecs} unit={unit} onScrub={onScrub} className="h-[210px] md:h-[280px]" />
        ) : (
          <div className="h-[210px] md:h-[280px]" />
        )}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-ink to-transparent md:hidden"
        />
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <Segmented options={RANGE_OPTIONS} value={range} onChange={onRange} size="sm" ariaLabel="Range" />
        {footer}
      </div>
    </section>
  );
}
