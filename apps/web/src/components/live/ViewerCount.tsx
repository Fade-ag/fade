"use client";

import { AnimatePresence, motion } from "motion/react";
import { Num } from "@/components/ui/Num";
import { cn } from "@/lib/cn";
import { usePresence } from "@/lib/live/usePresence";

/**
 * Live viewer count (Supabase Realtime presence). Renders nothing until the first real sync.
 * `active` = this reel is on screen (only then is this tab counted). slug null = lobby.
 */
export function ViewerCount({
  slug,
  active = true,
  className,
}: {
  slug: string | null;
  active?: boolean;
  className?: string;
}) {
  const count = usePresence(slug, { track: active });
  return (
    <AnimatePresence initial={false}>
      {count != null && count > 0 && (
        <motion.span
          key="viewers"
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.9 }}
          transition={{ type: "spring", stiffness: 520, damping: 32 }}
          aria-label={`${count} watching`}
          className={cn(
            "inline-flex h-9 items-center gap-1.5 rounded-full bg-ink/40 px-3 text-fg ring-1 ring-line backdrop-blur-md",
            className,
          )}
        >
          <svg width={15} height={15} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.75} aria-hidden className="text-mute">
            <path d="M1.8 10S4.8 4.5 10 4.5 18.2 10 18.2 10 15.2 15.5 10 15.5 1.8 10 1.8 10Z" strokeLinejoin="round" />
            <circle cx="10" cy="10" r="2.6" />
          </svg>
          <Num value={count} format="int" className="text-[12px] leading-none" />
        </motion.span>
      )}
    </AnimatePresence>
  );
}
