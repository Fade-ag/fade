"use client";

import { motion, useReducedMotion } from "motion/react";
import { IconExternal } from "@/components/app/Icons";
import { cn } from "@/lib/cn";
import { play } from "@/lib/hooks/sound";
import { useNow } from "@/lib/hooks/useNow";
import { channelUrl } from "@/lib/video/channels";

/** Shared bits of the video reels. Everything here sits around the player, never on it. */

/** The reel frame every feed card uses (same width, padding and top inset as Reel/KalshiReel). */
export const REEL_FRAME = "relative mx-auto flex h-full w-full max-w-[560px] flex-col overflow-hidden px-3 pt-[56px] pb-3 md:px-4";

/** Quiet field behind a video reel: no imagery (the thumbnail is only ever the poster). */
export function ReelField() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      <div className="absolute inset-0 bg-[radial-gradient(120%_60%_at_50%_0%,rgb(255_255_255/0.045),transparent_60%)]" />
      <div className="absolute inset-x-0 bottom-0 h-1/2 bg-[radial-gradient(90%_60%_at_50%_100%,rgb(184_255_44/0.06),transparent_70%)]" />
    </div>
  );
}

/** Channel attribution: the channel's own name, linking to its YouTube page. */
export function ChannelLink({ channelId, title, className }: { channelId: string; title: string; className?: string }) {
  return (
    <a
      href={channelUrl(channelId)}
      target="_blank"
      rel="noreferrer"
      onClick={() => play("click")}
      className={cn(
        "type-display inline-flex h-6 min-w-0 items-center rounded-full border border-line-2 bg-ink-1/70 px-2.5 text-[9.5px] tracking-[0.08em] text-chrome transition-colors hover:text-fg",
        className,
      )}
    >
      <span className="truncate">{title.toUpperCase()}</span>
    </a>
  );
}

/** 35M, 4H, 2D since `iso` (blank until the clock is live, so server and client HTML match). */
export function Ago({ iso, className }: { iso: string; className?: string }) {
  const now = useNow();
  const t = Date.parse(iso);
  if (!now || !Number.isFinite(t)) return null;
  const m = Math.max(1, Math.floor((now - t) / 60_000));
  const text = m < 60 ? `${m}M AGO` : m < 48 * 60 ? `${Math.floor(m / 60)}H AGO` : `${Math.floor(m / 1440)}D AGO`;
  return <span className={cn("num shrink-0 text-[10.5px] tracking-[0.04em] text-dim", className)}>{text}</span>;
}

/** WATCH ON YOUTUBE: the canonical youtube.com URL (the YouTube app opens it on phones). */
export function WatchLink({ href, className }: { href: string; className?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={() => play("click")}
      className={cn("type-label inline-flex shrink-0 items-center gap-1 text-[10px] text-mute transition-colors hover:text-fg", className)}
    >
      WATCH ON YOUTUBE
      <IconExternal size={11} />
    </a>
  );
}

/** Crimson LIVE NEWS chip with a beating dot. */
export function LiveChip({ className }: { className?: string }) {
  const reduce = useReducedMotion();
  return (
    <span
      className={cn(
        "type-display inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full bg-fade px-2.5 text-[9.5px] tracking-[0.08em] text-white shadow-[0_0_20px_-4px_rgb(255_46_91/0.85),inset_0_1px_0_rgb(255_255_255/0.45)]",
        className,
      )}
    >
      <motion.span
        aria-hidden
        className="size-1.5 rounded-full bg-white"
        animate={reduce ? undefined : { opacity: [1, 0.25, 1] }}
        transition={{ duration: 1.1, repeat: Infinity }}
      />
      LIVE NEWS
    </span>
  );
}
