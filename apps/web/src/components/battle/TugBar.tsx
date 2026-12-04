"use client";

import { motion, useReducedMotion, useSpring, useTransform } from "motion/react";
import { useEffect } from "react";
import { cn } from "@/lib/cn";
import { Num } from "@/components/ui/Num";

/**
 * Tug-of-war pool bar: RIDE lime vs FADE crimson split by pool share, sprung so a
 * new bet yanks the seam over (with overshoot). `impact` changes fire a seam flash.
 */
export function TugBar({
  ride,
  fade,
  size = "big",
  impact,
  className,
}: {
  ride: number;
  fade: number;
  size?: "mini" | "big";
  impact?: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const total = ride + fade;
  const raw = total > 0 ? ride / total : 0.5;
  const share = Math.min(0.97, Math.max(0.03, raw));

  const s = useSpring(share, reduce ? { stiffness: 1000, damping: 100 } : { stiffness: 140, damping: 13, mass: 0.9 });
  useEffect(() => {
    s.set(share);
  }, [share, s]);
  const rideW = useTransform(s, (v) => `${v * 100}%`);
  const fadeW = useTransform(s, (v) => `${(1 - v) * 100}%`);

  if (size === "mini") {
    return (
      <div className={cn("relative h-[7px] w-full", className)} role="img" aria-label={`RIDE ${Math.round(raw * 100)}% · FADE ${Math.round((1 - raw) * 100)}%`}>
        <div className="absolute inset-0 overflow-hidden rounded-full bg-ink-3">
          <motion.div className="absolute inset-y-0 left-0 bg-[linear-gradient(90deg,#6fae00,#b8ff2c)]" style={{ width: rideW }} />
          <motion.div className="absolute inset-y-0 right-0 bg-[linear-gradient(90deg,#ff2e5b,#b80d34)]" style={{ width: fadeW }} />
        </div>
        <motion.span
          aria-hidden
          className="absolute -top-[4px] -bottom-[4px] w-[3px] -translate-x-1/2 rounded-full bg-white shadow-[0_0_8px_2px_rgb(255_255_255/0.55),0_0_18px_4px_rgb(255_255_255/0.16)]"
          style={{ left: rideW }}
        />
      </div>
    );
  }

  return (
    <div className={cn("relative", className)}>
      <motion.div
        key={impact}
        initial={impact ? { scaleY: 1.18 } : false}
        animate={{ scaleY: 1 }}
        transition={{ type: "spring", stiffness: 600, damping: 14 }}
        className="relative h-14 w-full md:h-16"
        role="img"
        aria-label={`Pool split: RIDE ${Math.round(raw * 100)}%, FADE ${Math.round((1 - raw) * 100)}%`}
      >
        <div className="absolute inset-0 overflow-hidden rounded-[16px] bg-ink-2 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.06)]">
          <motion.div
            className="absolute inset-y-0 left-0 bg-[linear-gradient(180deg,#d4ff6e_0%,#b8ff2c_40%,#8fd400_100%)] shadow-[inset_0_1px_0_rgb(255_255_255/0.6),inset_0_-3px_0_rgb(0_0_0/0.18)]"
            style={{ width: rideW }}
          >
            <span className="absolute inset-y-0 left-4 flex items-center">
              <Num value={raw * 100} format="int" className="text-[15px] font-bold text-ink/80" />
              <span className="num text-[11px] font-bold text-ink/60">%</span>
            </span>
          </motion.div>
          <motion.div
            className="absolute inset-y-0 right-0 bg-[linear-gradient(180deg,#ff6c8c_0%,#ff2e5b_40%,#c9123c_100%)] shadow-[inset_0_1px_0_rgb(255_255_255/0.4),inset_0_-3px_0_rgb(0_0_0/0.22)]"
            style={{ width: fadeW }}
          >
            <span className="absolute inset-y-0 right-4 flex items-center">
              <Num value={(1 - raw) * 100} format="int" className="text-[15px] font-bold text-white/85" />
              <span className="num text-[11px] font-bold text-white/65">%</span>
            </span>
          </motion.div>
          {/* specular sweep */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-[linear-gradient(180deg,rgb(255_255_255/0.16),transparent)]" />
        </div>
        {/* glowing seam */}
        <motion.span aria-hidden className="absolute -inset-y-2.5 w-0" style={{ left: rideW }}>
          <motion.span
            className="absolute inset-y-0 left-1/2 w-[4px] -translate-x-1/2 rounded-full bg-white"
            animate={reduce ? undefined : { opacity: [0.85, 1, 0.85] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
            style={{
              boxShadow:
                "0 0 10px 2px rgb(255 255 255 / 0.7), 0 0 26px 6px rgb(245 197 66 / 0.45), 0 0 60px 10px rgb(255 255 255 / 0.12)",
            }}
          />
          {impact ? (
            <motion.span
              key={impact}
              className="absolute top-1/2 left-1/2 h-24 w-24 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgb(255_255_255/0.9),rgb(255_255_255/0.3)_35%,transparent_70%)]"
              initial={{ scale: 0.2, opacity: 1 }}
              animate={{ scale: 1.6, opacity: 0 }}
              transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
            />
          ) : null}
        </motion.span>
      </motion.div>
    </div>
  );
}
