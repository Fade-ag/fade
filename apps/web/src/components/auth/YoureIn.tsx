"use client";

import { motion } from "motion/react";
import { useEffect, useRef } from "react";
import { cn, echoColor } from "@/lib/cn";

const WORN =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='220' height='220'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' seed='11'/><feColorMatrix values='0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -2.4 0 0 0 1.75'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>\")";

const LABEL = "YOU’RE IN";
const BOX =
  "type-display whitespace-nowrap rounded-[14px] border-[4px] px-[0.32em] pt-[0.12em] pb-[0.06em] leading-none text-[38px] md:text-[46px]";

/** Rubber-stamp finish over the sheet: slams in, echo outlines trail out, then calls onSlam(el) for sparks. */
export function YoureIn({ reduce, onSlam }: { reduce: boolean; onSlam: (el: HTMLElement) => void }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = window.setTimeout(() => ref.current && onSlam(ref.current), reduce ? 0 : 150);
    return () => window.clearTimeout(t);
  }, [onSlam, reduce]);

  return (
    <motion.div
      className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
      initial={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.2 } }}
    >
      <motion.div
        ref={ref}
        role="status"
        aria-live="assertive"
        aria-label="You're in"
        className="relative select-none"
        initial={reduce ? { opacity: 0, rotate: -8 } : { scale: 2.5, opacity: 0, rotate: -24 }}
        animate={{ scale: 1, opacity: 1, rotate: -8 }}
        transition={reduce ? { duration: 0.15 } : { type: "spring", stiffness: 520, damping: 17, mass: 1.1 }}
      >
        {[4, 3, 2, 1].map((i) => (
          <motion.span
            key={i}
            aria-hidden
            className={cn(BOX, "absolute inset-0 border-[1.5px] text-transparent")}
            style={{ borderColor: echoColor(i / 4, 0.55), WebkitTextStroke: `1px ${echoColor(i / 4, 0.75)}` }}
            initial={reduce ? { x: i * 7, y: i * 5, opacity: 0.9 - i * 0.18 } : { x: 0, y: 0, opacity: 0 }}
            animate={{ x: i * 7, y: i * 5, opacity: 0.9 - i * 0.18 }}
            transition={{ delay: reduce ? 0 : 0.16 + i * 0.04, type: "spring", stiffness: 300, damping: 22 }}
          >
            {LABEL}
          </motion.span>
        ))}
        <span
          aria-hidden
          className={cn(BOX, "relative block border-ride text-ride")}
          style={{
            boxShadow: "0 0 44px -6px rgb(184 255 44 / 0.45), inset 0 0 24px -8px rgb(184 255 44 / 0.55)",
            textShadow: "0 0 28px rgb(184 255 44 / 0.4)",
            WebkitMaskImage: WORN,
            maskImage: WORN,
          }}
        >
          {LABEL}
        </span>
      </motion.div>
    </motion.div>
  );
}
