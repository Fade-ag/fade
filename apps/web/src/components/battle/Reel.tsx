"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AiRead, BetAlerts, ChatPanel, PriceChart, ViewerCount } from "@/components/app/kit";
import { IconChevronLeft } from "@/components/app/Icons";
import { LiveBattlePill } from "@/components/reels/LiveBattlePill";
import { cn } from "@/lib/cn";
import { isRolling, leader, phaseOf } from "@/lib/data/shape";
import { play } from "@/lib/hooks/sound";
import { useBet } from "@/lib/hooks/useBet";
import { useNow } from "@/lib/hooks/useNow";
import { usePrice } from "@/lib/hooks/usePrices";
import { useStake } from "@/lib/hooks/useStake";
import type { BattleRow } from "@/lib/types";
import { useFadeWallet } from "@/lib/wallet/context";
import { BetButtons, FundsButton, ReceiptLine, StakePills } from "./BetControls";
import { PhaseClock } from "./Clock";
import { CallQuote, KolLine, LiveBadge, LivePrice, PoolRow, TargetLine } from "./parts";
import { Stamp } from "./Stamp";
import { SolscanLink } from "./trust";
import { TugBar } from "./TugBar";

/**
 * One full-screen reel. `near` = active or adjacent: only those mount the canvas chart,
 * chat and AI read, so a long feed stays at 60fps.
 */
export function Reel({
  battle,
  active,
  near,
  wide,
  accept,
}: {
  battle: BattleRow;
  active: boolean;
  near: boolean;
  /** Desktop: chat lives in the side rail, not over the reel. */
  wide: boolean;
  accept: (row: BattleRow | null) => void;
}) {
  const w = useFadeWallet();
  const flow = useBet(battle, accept);
  const view = flow.view;
  const now = useNow();
  const phase = phaseOf(view, now);
  const [choice, amount, choose] = useStake(w.usdcBalance);
  const price = usePrice(view.asset);
  const lead = view.status === "open" ? leader(view.direction, price, view.target_price) : view.status === "settled" ? view.outcome : null;

  // pool shift on the focused reel: seam yank + click
  const pools = `${view.ride_pool}:${view.fade_pool}`;
  const last = useRef(pools);
  const [impact, setImpact] = useState(0);
  useEffect(() => {
    if (last.current === pools) return;
    last.current = pools;
    setImpact((n) => n + 1);
    if (active) play("pop");
  }, [pools, active]);

  const onBet = useCallback((side: "ride" | "fade", el: Element | null) => void flow.bet(side, amount, el), [flow, amount]);
  const showFunds = w.authenticated && !!w.address && (flow.needsFunds || w.usdcBalance === 0);
  const href = `/b/${view.slug}`;

  return (
    <article className="relative mx-auto flex h-full w-full max-w-[560px] flex-col px-3 pt-[56px] pb-3 md:px-4">
      {/* mood light: who is winning right now */}
      <div
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 h-2/3 transition-opacity duration-700",
          lead ? "opacity-100" : "opacity-0",
        )}
        style={{
          background:
            lead === "fade"
              ? "radial-gradient(90% 60% at 50% 100%, rgb(255 46 91 / 0.16), transparent 70%)"
              : "radial-gradient(90% 60% at 50% 100%, rgb(184 255 44 / 0.13), transparent 70%)",
        }}
      />

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-2">
          <KolLine battle={view} size={40} className="min-w-0 flex-1" />
          <LiveBadge battle={view} />
          {near && <ViewerCount slug={view.slug} active={active} />}
        </div>

        {view.status === "open" && <LiveBattlePill className="mt-2.5 self-start" />}

        <Link href={href} onClick={() => play("whoosh")} className="mt-3 block" aria-label="Open battle">
          <CallQuote text={view.call_text} lines={2} quoted={!isRolling(view)} className="text-[16px] leading-[1.32]" />
          <TargetLine battle={view} className="mt-3 text-[clamp(26px,8vw,36px)]" />
        </Link>

        <div className="mt-3 flex items-start justify-between gap-3">
          <LivePrice battle={view} size="md" />
          {view.status === "open" && <PhaseClock battle={view} size="md" sound={active} align="right" />}
        </div>

        {/* chart + stream overlays */}
        <div className="relative mt-3 min-h-[140px] flex-1 overflow-hidden rounded-card bg-ink-1/60 ring-1 ring-line">
          {near ? (
            <PriceChart
              asset={view.asset}
              target={view.target_price}
              direction={view.direction}
              createdAt={view.created_at}
              closeAt={view.close_at}
              expiryAt={view.expiry_at}
              status={view.status}
              outcome={view.outcome}
              settlePrice={view.settle_price}
              variant="card"
              finale={active}
              className="absolute inset-0 h-full w-full"
            />
          ) : null}
          <Link href={href} aria-hidden tabIndex={-1} className="absolute inset-0" onClick={() => play("whoosh")} />
          {near && (
            <div className="pointer-events-none absolute inset-x-3 top-3 z-10">
              <BetAlerts slug={view.slug} active={active} />
            </div>
          )}
          {near && !wide && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex max-h-[72%] flex-col justify-end p-3 pr-14">
              <ChatPanel slug={view.slug} variant="overlay" active={active} />
            </div>
          )}
          {view.status !== "open" && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-ink/30">
              <Stamp battle={view} size="md" />
            </div>
          )}
        </div>

        {near && (
          <div className="mt-2.5">
            <AiRead slug={view.slug} variant="strip" status={view.status} />
          </div>
        )}

        <PoolRow battle={view} size="sm" className="mt-3" />
        <TugBar ride={view.ride_pool} fade={view.fade_pool} size="mini" impact={impact} className="mt-2.5" />
      </div>

      {/* quick bets */}
      <div className="relative mt-3">
        {phase.kind === "open" ? (
          <motion.div layout className="flex flex-col gap-2">
            <StakePills choice={choice} onChoose={choose} balance={w.usdcBalance} size="sm" />
            {showFunds && <FundsButton size="sm" />}
            <BetButtons
              battle={view}
              amount={amount}
              pending={flow.pending}
              onBet={onBet}
              burst={flow.burst}
              burstSide={flow.receipt?.side ?? null}
              size="lg"
              disabled={!w.enabled}
            />
            <ReceiptLine receipt={flow.receipt} battle={view} />
          </motion.div>
        ) : (
          <Link
            href={href}
            onClick={() => play("whoosh")}
            className="glass flex h-14 items-center justify-between rounded-[16px] px-4"
          >
            <span className="type-label text-fg">
              {phase.kind === "locked" ? "BETS CLOSED" : phase.kind === "settling" ? "SETTLING" : "SEE RESULT"}
            </span>
            {phase.kind === "locked" ? (
              <PhaseClock battle={view} size="sm" align="right" />
            ) : (
              <IconChevronLeft size={18} className="rotate-180 text-mute" />
            )}
          </Link>
        )}
        <div className="mt-2 flex h-3.5 items-center justify-end">
          <SolscanLink address={view.address} />
        </div>
      </div>
    </article>
  );
}
