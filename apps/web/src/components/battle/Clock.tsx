"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";
import { countdown } from "@/lib/format";
import { PHASE_LABEL, phaseOf, resultLabel } from "@/lib/data/shape";
import { play } from "@/lib/hooks/sound";
import { useNow } from "@/lib/hooks/useNow";
import type { BattleRow } from "@/lib/types";

/** Digits that roll vertically when they change (fixed-width slots, no jitter). */
export function RollDigits({ text, className }: { text: string; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <span className={cn("num inline-flex overflow-hidden leading-none", className)} aria-label={text}>
      {text.split("").map((ch, i) => (
        <span key={i} className="relative inline-block" aria-hidden style={{ width: /\d/.test(ch) ? "0.62em" : ch === " " ? "0.32em" : "0.42em" }}>
          <AnimatePresence initial={false} mode="popLayout">
            <motion.span
              key={ch}
              className="inline-block w-full text-center"
              initial={reduce ? false : { y: "-70%", opacity: 0 }}
              animate={{ y: "0%", opacity: 1 }}
              exit={reduce ? undefined : { y: "70%", opacity: 0 }}
              transition={{ type: "spring", stiffness: 700, damping: 40 }}
            >
              {ch}
            </motion.span>
          </AnimatePresence>
        </span>
      ))}
    </span>
  );
}

/**
 * BETS CLOSE IN → SETTLES IN → SETTLING… → result. Pulses crimson in the last minute.
 * `sound` (the focused battle only) ticks each second of the last minute.
 */
export function PhaseClock({
  battle,
  size = "md",
  sound = false,
  className,
  align = "left",
}: {
  battle: Pick<BattleRow, "status" | "outcome" | "close_at" | "expiry_at">;
  size?: "sm" | "md" | "lg";
  sound?: boolean;
  className?: string;
  align?: "left" | "right";
}) {
  const now = useNow();
  const ph = phaseOf(battle, now);
  const secs = ph.until != null && now ? Math.max(0, Math.ceil((ph.until - now) / 1000)) : null;
  const urgent = (ph.kind === "open" || ph.kind === "locked") && secs != null && secs <= 60;
  const result = resultLabel(battle);

  const lastTick = useRef<number | null>(null);
  useEffect(() => {
    if (!sound || !urgent || secs == null || lastTick.current === secs) return;
    lastTick.current = secs;
    if (ph.kind === "locked" && secs <= 10) return; // the chart's heartbeat owns the finale
    play(ph.kind === "open" && secs <= 3 ? "countdown" : "tick");
  }, [sound, urgent, secs, ph.kind]);

  const label = ph.kind === "settled" || ph.kind === "void" ? "RESULT" : PHASE_LABEL[ph.kind];
  const digits = size === "lg" ? "text-[30px] md:text-[34px]" : size === "md" ? "text-[22px]" : "text-[15px]";

  return (
    <div className={cn("flex flex-col gap-1.5", align === "right" && "items-end", className)}>
      <span className={cn("type-label", size === "sm" && "text-[9.5px]", urgent && "text-fade")}>{label}</span>
      {ph.kind === "open" || ph.kind === "locked" ? (
        <motion.span
          className={cn("font-medium", urgent ? "text-fade" : "text-fg")}
          animate={urgent ? { scale: [1, 1.06, 1], opacity: [1, 0.82, 1] } : { scale: 1, opacity: 1 }}
          transition={urgent ? { duration: 1, repeat: Infinity, ease: "easeInOut" } : { duration: 0.2 }}
          style={{ transformOrigin: align === "right" ? "right center" : "left center" }}
        >
          <RollDigits text={secs == null ? "--:--:--" : countdown(secs)} className={digits} />
        </motion.span>
      ) : ph.kind === "settling" ? (
        <motion.span
          className={cn("type-display text-chrome", size === "lg" ? "text-[22px]" : size === "md" ? "text-[17px]" : "text-[12px]")}
          animate={{ opacity: [0.45, 1, 0.45] }}
          transition={{ duration: 1.4, repeat: Infinity }}
        >
          SETTLING
        </motion.span>
      ) : (
        <span
          className={cn(
            "type-display",
            size === "lg" ? "text-[22px]" : size === "md" ? "text-[17px]" : "text-[12px]",
            battle.status === "void" ? "text-chrome" : battle.outcome === "ride" ? "text-ride" : "text-fade",
          )}
        >
          {result}
        </span>
      )}
    </div>
  );
}
