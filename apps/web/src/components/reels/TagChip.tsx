"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { IconClose } from "@/components/app/Icons";
import { play } from "@/lib/hooks/sound";
import { liveHref } from "@/lib/reels/href";

/** The feed's active tag filter (/app?tag=NVDA). The x clears it. */
export function TagChip({ tag }: { tag: string }) {
  return (
    <motion.span
      initial={{ opacity: 0, y: -6, scale: 0.92 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      className="pointer-events-auto inline-flex h-7 items-center gap-1 rounded-full border border-ride/50 bg-ink-1/90 pr-1 pl-3 shadow-[0_0_18px_-6px_rgb(184_255_44/0.7)] backdrop-blur"
    >
      <span className="num text-[11px] font-semibold tracking-[0.06em] text-ride">#{tag}</span>
      <Link
        href={liveHref(null)}
        replace
        scroll={false}
        onClick={() => play("click")}
        aria-label={`Clear ${tag} filter`}
        className="inline-flex h-5 w-5 items-center justify-center rounded-full text-mute hover:bg-white/10 hover:text-fg"
      >
        <IconClose size={11} />
      </Link>
    </motion.span>
  );
}
