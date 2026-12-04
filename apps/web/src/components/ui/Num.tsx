"use client";

import { motion, useSpring, useTransform } from "motion/react";
import { useEffect } from "react";
import { cn } from "@/lib/cn";
import { mult, pct, price, usd } from "@/lib/format";

type Format = "usd" | "usdCompact" | "usdCents" | "mult" | "pct" | "price" | "int";

const FORMATTERS: Record<Format, (n: number) => string> = {
  usd: (n) => usd(n),
  usdCompact: (n) => usd(n, { compact: true }),
  usdCents: (n) => usd(n, { cents: true }),
  mult: (n) => mult(n),
  pct: (n) => pct(n),
  price: (n) => price(n),
  int: (n) => Math.round(n).toLocaleString("en-US"),
};

/** Tabular number that springs to new values (pools, multipliers, prices). */
export function Num({
  value,
  format = "usd",
  className,
  animate = true,
}: {
  value: number;
  format?: Format;
  className?: string;
  animate?: boolean;
}) {
  const spring = useSpring(value, { stiffness: 140, damping: 22, mass: 0.6 });
  const text = useTransform(spring, (v) => FORMATTERS[format](v));
  useEffect(() => {
    if (animate) spring.set(value);
    else spring.jump(value);
  }, [value, animate, spring]);
  return <motion.span className={cn("num", className)}>{text}</motion.span>;
}
