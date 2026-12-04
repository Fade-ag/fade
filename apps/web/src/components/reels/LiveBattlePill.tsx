"use client";

import { cn } from "@/lib/cn";

/** Glowing lime LIVE BATTLE pill: marks the KOL battles pinned above the Kalshi reels. */
export function LiveBattlePill({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "type-display inline-flex h-[22px] items-center gap-1.5 rounded-full bg-ride px-2.5 text-[9.5px] tracking-[0.08em] text-ink shadow-[0_0_20px_-3px_rgb(184_255_44/0.85),inset_0_1px_0_rgb(255_255_255/0.6)]",
        className,
      )}
    >
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-ink" />
      LIVE BATTLE
    </span>
  );
}
