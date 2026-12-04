"use client";

import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/cn";
import { countdown, pct } from "@/lib/format";
import { useNow } from "@/lib/hooks/useNow";
import type { BattleRead } from "@/lib/live/types";
import { useRead } from "@/lib/live/useRead";
import type { SideName, StatusName } from "@/lib/types";

/**
 * The battle's read: verdict + tags + signals. Badge says AI READ only when Claude wrote it
 * (`ai: true`); the rules-only read is labeled SIGNAL. Renders nothing when the read is
 * unavailable. Pass `status` so settlement refetches the final read at once.
 */
export function AiRead({
  slug,
  variant = "strip",
  status,
  rolling = false,
  className,
}: {
  slug: string;
  variant?: "strip" | "full";
  status?: StatusName;
  /** A 1H BLITZ (house market): no KOL, so no KOL HIT stat. */
  rolling?: boolean;
  className?: string;
}) {
  const { read, status: state, fetchedAt } = useRead(slug, { status });
  if (state === "offline" && !read) return null;
  if (!read) return variant === "full" ? <FullSkeleton className={className} /> : <StripSkeleton className={className} />;
  return variant === "full" ? (
    <Full read={read} fetchedAt={fetchedAt} rolling={rolling} className={className} />
  ) : (
    <Strip read={read} className={className} />
  );
}

const LEAN_TEXT: Record<SideName, string> = { ride: "text-ride", fade: "text-fade" };

function Badge({ ai }: { ai: boolean }) {
  return ai ? (
    <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-[linear-gradient(180deg,#ffffff_0%,#dfe3e8_60%,#c3c8d0_100%)] px-2 text-[9.5px] font-bold tracking-[0.14em] text-ink">
      <span aria-hidden className="h-1 w-1 animate-pulse rounded-full bg-ink" />
      AI READ
    </span>
  ) : (
    <span className="inline-flex h-5 shrink-0 items-center rounded-full px-2 text-[9.5px] font-bold tracking-[0.14em] text-mute ring-1 ring-line-2">
      SIGNAL
    </span>
  );
}

function Strip({ read, className }: { read: BattleRead; className?: string }) {
  return (
    <div className={cn("glass flex h-10 min-w-0 items-center gap-2.5 overflow-hidden rounded-full pr-3 pl-2", className)}>
      <Badge ai={read.ai} />
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={read.verdict}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ type: "spring", stiffness: 480, damping: 34 }}
          className={cn("type-display shrink-0 text-[12.5px] tracking-[0.02em]", read.lean ? LEAN_TEXT[read.lean] : "text-fg")}
        >
          {read.verdict}
        </motion.span>
      </AnimatePresence>
      <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
        {read.tags.map((t) => (
          <span key={t} className="type-label shrink-0 whitespace-nowrap text-[10px] text-mute">
            <span aria-hidden className="mr-1.5 text-dim">
              ·
            </span>
            {t}
          </span>
        ))}
      </span>
    </div>
  );
}

function Full({ read, fetchedAt, rolling, className }: { read: BattleRead; fetchedAt: number; rolling: boolean; className?: string }) {
  const now = useNow();
  const s = read.signals;
  const secsLeft = read.final ? 0 : now && fetchedAt ? Math.max(0, s.secsLeft - (now - fetchedAt) / 1000) : s.secsLeft;
  const ended = read.final || secsLeft <= 0;
  const cells: { label: string; value: string; tone?: string }[] = [
    { label: "TO TARGET", value: s.distancePct == null ? "—" : pct(s.distancePct) },
    {
      label: "1H MOVE",
      value: s.momentum1hPct == null ? "—" : pct(s.momentum1hPct),
      tone: s.momentum1hPct == null || s.momentum1hPct === 0 ? undefined : s.momentum1hPct > 0 ? "text-ride" : "text-fade",
    },
    { label: "RIDE ODDS", value: s.rideOdds == null ? "—" : `${Math.round(s.rideOdds * 100)}%` },
    ...(rolling ? [] : [{ label: "KOL HIT", value: s.kolHitRate == null ? "—" : `${Math.round(s.kolHitRate * 100)}%` }]),
    { label: ended ? "ENDED" : "ENDS IN", value: ended ? "—" : countdown(secsLeft) },
  ];

  return (
    <section aria-label={read.ai ? "AI read" : "Signal"} className={cn("glass overflow-hidden rounded-card", className)}>
      <div className="flex items-center gap-2 px-4 pt-4">
        <Badge ai={read.ai} />
        {read.final && <span className="type-label text-[10px]">FINAL</span>}
      </div>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.h3
          key={read.verdict}
          initial={{ opacity: 0, y: 10, filter: "blur(4px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ type: "spring", stiffness: 420, damping: 34 }}
          className={cn("type-display px-4 pt-3 text-[26px] leading-[1.02] md:text-[30px]", read.lean ? LEAN_TEXT[read.lean] : "text-fg")}
        >
          {read.verdict}
        </motion.h3>
      </AnimatePresence>
      {read.tags.length > 0 && (
        <ul className="flex flex-wrap gap-1.5 px-4 pt-3">
          {read.tags.map((t) => (
            <li key={t} className="type-label inline-flex h-6 items-center rounded-full px-2.5 text-[10px] text-fg/80 ring-1 ring-line-2">
              {t}
            </li>
          ))}
        </ul>
      )}
      <dl className={cn("mt-4 grid border-t border-line", cells.length === 4 ? "grid-cols-4" : "grid-cols-5")}>
        {cells.map((c, i) => (
          <div key={c.label} className={cn("min-w-0 px-2 py-3 text-center", i > 0 && "border-l border-line")}>
            <dt className="type-label truncate text-[9px] tracking-[0.1em]">{c.label}</dt>
            <dd className={cn("num mt-1.5 truncate text-[12.5px] text-fg", c.tone)}>{c.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Shimmer({ className }: { className?: string }) {
  return <span aria-hidden className={cn("block animate-pulse rounded-full bg-white/[0.06]", className)} />;
}

function StripSkeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("glass flex h-10 items-center gap-2.5 rounded-full pr-3 pl-2", className)}>
      <Shimmer className="h-5 w-16" />
      <Shimmer className="h-3 w-28" />
      <Shimmer className="h-3 w-16" />
    </div>
  );
}

function FullSkeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("glass overflow-hidden rounded-card", className)}>
      <div className="space-y-3 px-4 pt-4 pb-4">
        <Shimmer className="h-5 w-16" />
        <Shimmer className="h-7 w-2/3" />
        <div className="flex gap-1.5">
          <Shimmer className="h-6 w-24" />
          <Shimmer className="h-6 w-20" />
        </div>
      </div>
      <div className="h-[58px] border-t border-line" />
    </div>
  );
}
