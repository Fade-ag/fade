"use client";

import { motion } from "motion/react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type PointerEvent,
  type ReactNode,
} from "react";
import { cn, echoColor } from "@/lib/cn";
import { sfx } from "@/lib/sfx";

export type EchoTone = "ride" | "fade" | "chrome" | "gold" | "ghost";
type Size = "sm" | "md" | "lg" | "xl";

const TONE: Record<EchoTone, string> = {
  ride: "bg-ride text-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.65),inset_0_-3px_0_rgb(0_0_0/0.16),0_14px_34px_-14px_rgb(184_255_44/0.7)]",
  fade: "bg-fade text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.45),inset_0_-3px_0_rgb(0_0_0/0.22),0_14px_34px_-14px_rgb(255_46_91/0.7)]",
  chrome:
    "bg-[linear-gradient(180deg,#ffffff_0%,#e6e9ee_45%,#c3c8d0_100%)] text-ink shadow-[inset_0_1px_0_#fff,inset_0_-3px_0_rgb(0_0_0/0.18),0_16px_40px_-16px_rgb(255_255_255/0.35)]",
  gold: "bg-[linear-gradient(180deg,#ffe28f_0%,#f5c542_55%,#d39a17_100%)] text-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.7),inset_0_-3px_0_rgb(0_0_0/0.18),0_14px_34px_-14px_rgb(245_197_66/0.6)]",
  ghost: "glass text-fg",
};

const SIZE: Record<Size, string> = {
  sm: "h-9 px-4 text-[12px] rounded-[12px]",
  md: "h-12 px-6 text-[14px] rounded-[14px]",
  lg: "h-14 px-8 text-[16px] rounded-[16px]",
  xl: "h-16 px-10 text-[19px] rounded-[18px]",
};

/** Which way the echo trail streams out from the button. RIDE and FADE pull apart. */
const TRAIL: Record<EchoTone, [number, number]> = {
  ride: [-1, 0.55],
  fade: [1, 0.55],
  chrome: [-1, 0.5],
  gold: [-1, 0.5],
  ghost: [-1, 0.5],
};

const ECHOES = 6;

const MotionLink = motion.create(Link);

type Props = Omit<ComponentPropsWithoutRef<typeof motion.button>, "children"> & {
  tone?: EchoTone;
  size?: Size;
  children: ReactNode;
  /** Text drawn in the outline echoes; defaults to children when it is a string. */
  echoLabel?: string;
  /** Override the trail direction [x, y]. */
  trail?: [number, number];
  /** Fire an echo burst from outside (e.g. on bet confirm). Change the value to fire. */
  burstKey?: number | string;
  silent?: boolean;
  /** Render as a real link (crawlable, opens in a new tab with cmd/ctrl-click). */
  href?: string;
};

/**
 * Tactile button with the FADE kinetic echo: on hover/tap, outline copies of the
 * button stream out behind it, shifting lime -> crimson.
 */
export function EchoButton({
  tone = "chrome",
  size = "md",
  children,
  echoLabel,
  trail,
  burstKey,
  silent,
  className,
  disabled,
  onPointerEnter,
  onPointerDown,
  href,
  ...rest
}: Props) {
  const [bursts, setBursts] = useState<number[]>([]);
  const last = useRef(0);
  const label = echoLabel ?? (typeof children === "string" ? children : "");
  const [dx, dy] = trail ?? TRAIL[tone];

  const fire = useCallback(() => {
    const now = performance.now();
    if (now - last.current < 220) return;
    last.current = now;
    const id = now;
    setBursts((b) => [...b.slice(-2), id]);
    window.setTimeout(() => setBursts((b) => b.filter((x) => x !== id)), 1100);
  }, []);

  useEffect(() => {
    if (burstKey !== undefined) fire();
  }, [burstKey, fire]);

  const face = {
    whileHover: disabled ? undefined : { y: -1 },
    whileTap: disabled ? undefined : { scale: 0.965, y: 1 },
    transition: { type: "spring" as const, stiffness: 650, damping: 32 },
    onPointerEnter: (e: PointerEvent<HTMLElement>) => {
      if (!disabled && e.pointerType === "mouse") fire();
      onPointerEnter?.(e as PointerEvent<HTMLButtonElement>);
    },
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (!disabled) {
        fire();
        if (!silent) sfx.click();
      }
      onPointerDown?.(e as PointerEvent<HTMLButtonElement>);
    },
    className: cn(
      "relative inline-flex select-none items-center justify-center gap-2 type-display tracking-[0.02em] transition-[filter,opacity] disabled:cursor-not-allowed disabled:opacity-40",
      SIZE[size],
      TONE[tone],
      className,
    ),
  };

  return (
    <span className={cn("relative inline-flex isolate", className?.includes("w-full") && "w-full")}>
      <span aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        {bursts.map((id) =>
          Array.from({ length: ECHOES }, (_, i) => {
            const t = i / (ECHOES - 1);
            const color = echoColor(t);
            return (
              <motion.span
                key={`${id}-${i}`}
                className={cn(
                  "absolute inset-0 flex items-center justify-center border-[1.5px] type-display tracking-[0.02em]",
                  SIZE[size],
                )}
                style={{ borderColor: color, color: "transparent", WebkitTextStroke: `1px ${color}` }}
                initial={{ x: 0, y: 0, opacity: 0, scale: 1 }}
                animate={{
                  x: dx * (i + 1) * 9,
                  y: dy * (i + 1) * 6,
                  opacity: [0, 0.95 - t * 0.55, 0],
                  scale: 1 + (i + 1) * 0.012,
                }}
                transition={{
                  duration: 0.7,
                  delay: i * 0.03,
                  ease: [0.16, 1, 0.3, 1],
                  opacity: { duration: 0.7, delay: i * 0.03, times: [0, 0.2, 1] },
                }}
              >
                {label}
              </motion.span>
            );
          }),
        )}
      </span>
      {href ? (
        <MotionLink
          href={href}
          {...(face as object)}
          {...(rest as object)}
          onPointerEnter={(e: PointerEvent<HTMLAnchorElement>) => face.onPointerEnter(e)}
          onPointerDown={(e: PointerEvent<HTMLAnchorElement>) => face.onPointerDown(e)}
        >
          {children}
        </MotionLink>
      ) : (
        <motion.button type="button" disabled={disabled} {...face} {...rest}>
          {children}
        </motion.button>
      )}
    </span>
  );
}
