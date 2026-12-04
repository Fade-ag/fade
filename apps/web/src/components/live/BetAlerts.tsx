"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { usd } from "@/lib/format";
import { fx } from "@/lib/fx";
import { isHouseWallet } from "@/lib/live/house";
import { betKey, verb, who } from "@/lib/live/shape";
import { play } from "@/lib/live/sound";
import { useBetStream } from "@/lib/live/useBets";
import type { BetRow } from "@/lib/types";

/** Bets at or above this (USDC) get gold, sparks and the big-bet sound. */
export const BIG_BET = 500;

const SHOW = 3;
const LIFE_MS = 3800;
const BIG_LIFE_MS = 5600;

interface Alert {
  id: string;
  bet: BetRow;
  big: boolean;
}

// One celebration per bet, even when several alert stacks show the same battle.
const celebrated = new Set<string>();
function celebrateOnce(id: string) {
  if (celebrated.has(id)) return false;
  celebrated.add(id);
  if (celebrated.size > 200) celebrated.delete(celebrated.values().next().value as string);
  return true;
}

/**
 * Stream-style bet alerts sliding in from realtime `bets` inserts (`8XK…3FD RODE $250`).
 * slug omitted = every battle. `active` = on screen: off-screen reels stay silent.
 * Place it in an absolutely positioned, pointer-events-none layer.
 */
export function BetAlerts({
  slug,
  active = true,
  className,
}: {
  slug?: string | null;
  active?: boolean;
  className?: string;
}) {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const t = timers.current;
    return () => {
      t.forEach(clearTimeout);
      t.clear();
    };
  }, []);

  useBetStream(slug, (bet) => {
    if (!(bet.amount > 0) || isHouseWallet(bet.wallet)) return; // house seeding a 1H BLITZ pot
    const id = betKey(bet);
    const big = bet.amount >= BIG_BET;
    setAlerts((list) => (list.some((a) => a.id === id) ? list : [{ id, bet, big }, ...list].slice(0, SHOW)));
    const t = setTimeout(() => {
      timers.current.delete(t);
      setAlerts((list) => list.filter((a) => a.id !== id));
    }, big ? BIG_LIFE_MS : LIFE_MS);
    timers.current.add(t);
  });

  return (
    <ol aria-live="polite" className={cn("pointer-events-none flex flex-col items-start gap-1.5", className)}>
      <AnimatePresence initial={false}>
        {alerts.map((a) => (
          <AlertPill key={a.id} alert={a} active={active} />
        ))}
      </AnimatePresence>
    </ol>
  );
}

function AlertPill({ alert, active }: { alert: Alert; active: boolean }) {
  const ref = useRef<HTMLLIElement>(null);
  const reduce = useReducedMotion();
  const { bet, big } = alert;
  const ride = bet.side === "ride";

  useEffect(() => {
    if (!big || !active || !celebrateOnce(alert.id)) return;
    play("bigbet");
    const t = setTimeout(() => fx.sparksAt(ref.current, { power: 2, tone: "gold" }), 140);
    return () => clearTimeout(t);
  }, [big, active, alert.id]);

  return (
    <motion.li
      ref={ref}
      layout={!reduce}
      initial={reduce ? { opacity: 0 } : { opacity: 0, x: -28, scale: 0.94 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, x: 14, transition: { duration: 0.22 } }}
      transition={{ type: "spring", stiffness: 560, damping: 34 }}
      className={cn(
        "flex h-8 items-center gap-2 rounded-full border bg-ink/75 pr-3 pl-2.5 backdrop-blur-md",
        big
          ? "border-gold/70 shadow-[0_0_0_1px_rgb(245_197_66/0.25),0_10px_30px_-8px_rgb(245_197_66/0.55)]"
          : "border-line-2",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          ride ? "bg-ride shadow-[0_0_8px_rgb(184_255_44/0.9)]" : "bg-fade shadow-[0_0_8px_rgb(255_46_91/0.9)]",
        )}
      />
      <span className="num text-[11.5px] tracking-[0.02em] text-fg/85">{who(bet.wallet)}</span>
      <span className={cn("type-display text-[11px] tracking-[0.04em]", ride ? "text-ride" : "text-fade")}>{verb(bet.side)}</span>
      <span className={cn("num text-[12px] font-semibold", big ? "text-gold" : "text-fg")}>{usd(bet.amount)}</span>
    </motion.li>
  );
}
