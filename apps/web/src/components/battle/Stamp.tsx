"use client";

import { motion, useReducedMotion } from "motion/react";
import { cn, echoColor } from "@/lib/cn";
import { resultLabel } from "@/lib/data/shape";
import type { BattleRow } from "@/lib/types";

const WORN =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='220' height='220'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' seed='7'/><feColorMatrix values='0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -2.4 0 0 0 1.75'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>\")";

/**
 * Rubber-stamp result: PRINTED (call right) / GOT REKT (call wrong) / REFUND (void),
 * with lime→crimson echo outlines. `slam` = it just happened (big spring drop).
 */
export function Stamp({
  battle,
  slam = false,
  size = "lg",
  className,
}: {
  battle: Pick<BattleRow, "status" | "outcome">;
  slam?: boolean;
  size?: "md" | "lg";
  className?: string;
}) {
  const reduce = useReducedMotion();
  const label = resultLabel(battle);
  if (!label) return null;
  const color = battle.status === "void" ? "#d9dde3" : battle.outcome === "ride" ? "#b8ff2c" : "#ff2e5b";
  const text = size === "lg" ? "text-[44px] md:text-[64px]" : "text-[30px]";
  const box = cn("type-display whitespace-nowrap rounded-[14px] border-[4px] px-[0.32em] pt-[0.12em] pb-[0.06em] leading-none", text);

  return (
    <motion.div
      aria-label={label}
      role="img"
      className={cn("pointer-events-none relative select-none", className)}
      initial={slam && !reduce ? { scale: 2.6, opacity: 0, rotate: -24 } : { scale: 1, opacity: 1, rotate: -9 }}
      animate={{ scale: 1, opacity: 1, rotate: -9 }}
      transition={{ type: "spring", stiffness: 520, damping: 17, mass: 1.1 }}
    >
      {[4, 3, 2, 1].map((i) => (
        <motion.span
          key={i}
          aria-hidden
          className={cn(box, "absolute inset-0 border-[1.5px] text-transparent")}
          style={{ borderColor: echoColor(i / 4, 0.55), WebkitTextStroke: `1px ${echoColor(i / 4, 0.7)}` }}
          initial={slam && !reduce ? { x: 0, y: 0, opacity: 0 } : { x: i * 7, y: i * 5, opacity: 0.9 - i * 0.18 }}
          animate={{ x: i * 7, y: i * 5, opacity: 0.9 - i * 0.18 }}
          transition={{ delay: slam ? 0.18 + i * 0.04 : 0, type: "spring", stiffness: 300, damping: 22 }}
        >
          {label}
        </motion.span>
      ))}
      <span
        className={cn(box, "relative block")}
        style={{
          color,
          borderColor: color,
          boxShadow: `0 0 40px -6px ${color}66, inset 0 0 22px -8px ${color}88`,
          textShadow: `0 0 26px ${color}55`,
          WebkitMaskImage: WORN,
          maskImage: WORN,
        }}
      >
        {label}
      </span>
    </motion.div>
  );
}
