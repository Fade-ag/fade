"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { PublicKey } from "@solana/web3.js";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AiRead, BetAlerts, ChatPanel, PriceChart, ViewerCount } from "@/components/app/kit";
import { IconChevronLeft, IconShare } from "@/components/app/Icons";
import { EchoButton } from "@/components/ui/EchoButton";
import { Num } from "@/components/ui/Num";
import { PostInline } from "@/components/video/TweetEmbed";
import { cn } from "@/lib/cn";
import { usd } from "@/lib/format";
import { fx } from "@/lib/fx";
import { isRolling, phaseOf, resultLabel } from "@/lib/data/shape";
import { requestSettle, syncBattle } from "@/lib/hooks/api";
import { play } from "@/lib/hooks/sound";
import { useBet } from "@/lib/hooks/useBet";
import { useLiveBattle } from "@/lib/hooks/useLiveBattle";
import { useNow } from "@/lib/hooks/useNow";
import { usePosition } from "@/lib/hooks/usePosition";
import { useStake } from "@/lib/hooks/useStake";
import { toast } from "@/lib/hooks/useToast";
import type { BattleRow } from "@/lib/types";
import { takeFresh } from "@/lib/hooks/fresh";
import { useMedia, WIDE } from "@/lib/hooks/useMedia";
import { txErrorLabel } from "@/lib/wallet/chain";
import { useFadeWallet } from "@/lib/wallet/context";
import { claimPayoutIxs, finalPayout } from "@/lib/wallet/sdk";
import { BetButtons, FundsButton, ReceiptLine, StakePills } from "./BetControls";
import { PhaseClock } from "./Clock";
import { CallQuote, KolLine, LiveBadge, LivePrice, PoolRow, TargetLine } from "./parts";
import { PositionCard } from "./PositionCard";
import { shareBattle } from "./share";
import { Stamp } from "./Stamp";
import { SolscanLink } from "./trust";
import { TugBar } from "./TugBar";

/** The money screen. Server passes the row (SEO); everything live hydrates here. */
export function BattleView({ initial }: { initial: BattleRow }) {
  const [battle, accept] = useLiveBattle(initial);
  const w = useFadeWallet();
  const { position, refresh: refreshPosition, addStake, markClaimed } = usePosition(battle.slug, w.address);
  const flow = useBet(battle, accept, addStake);
  const view = flow.view;
  const now = useNow();
  const phase = phaseOf(view, now);
  const [choice, amount, choose] = useStake(w.usdcBalance);
  const [impact, setImpact] = useState(0);
  const [slam, setSlam] = useState(false);
  const stampRef = useRef<HTMLDivElement>(null);

  // Pool shift: any change in pools (mine or anyone's) yanks the seam and clicks.
  const pools = `${view.ride_pool}:${view.fade_pool}`;
  const lastPools = useRef(pools);
  useEffect(() => {
    if (lastPools.current === pools) return;
    lastPools.current = pools;
    setImpact((n) => n + 1);
    play("pop");
  }, [pools]);

  // Expired but still open: ask the keeper once, then poll sync until it lands.
  const settleAsked = useRef(false);
  useEffect(() => {
    if (phase.kind !== "settling" || settleAsked.current) return;
    settleAsked.current = true;
    let tries = 0;
    let timer: number | undefined;
    const poll = async () => {
      const row = await syncBattle(battle.slug);
      accept(row);
      if ((!row || row.status === "open") && ++tries < 8) timer = window.setTimeout(poll, 7000);
    };
    void requestSettle(battle.slug).then(poll);
    return () => window.clearTimeout(timer);
  }, [phase.kind, battle.slug, accept]);

  // Settlement lands while watching: freeze → slam the stamp, shake, sparks for winners.
  const lastStatus = useRef(battle.status);
  useEffect(() => {
    const was = lastStatus.current;
    lastStatus.current = battle.status;
    if (was === "open" && battle.status !== "open") setSlam(true);
  }, [battle.status]);
  const slamFired = useRef(false);
  const latest = useRef({ battle, position });
  useEffect(() => {
    latest.current = { battle, position };
  });
  useEffect(() => {
    if (!slam || slamFired.current) return;
    slamFired.current = true;
    window.setTimeout(() => {
      const { battle: b, position: p } = latest.current;
      const won = p ? finalPayout(b, p) : 0;
      const staked = p ? p.ride_amount + p.fade_amount : 0;
      fx.shake(3);
      if (b.status !== "void") fx.flash(b.outcome === "ride" ? "ride" : "fade");
      if (won > 0 && b.status === "settled") {
        if (stampRef.current) fx.sparksAt(stampRef.current, { tone: "gold", power: 3 });
        play("win");
      } else if (staked > 0 && b.status === "settled") {
        play("rekt");
      } else {
        play(b.outcome === "ride" ? "win" : "rekt");
      }
    }, 200);
  }, [slam]);

  // Arrived from DEPLOY BATTLE: celebrate once.
  useEffect(() => {
    if (!takeFresh(battle.slug)) return;
    const t = window.setTimeout(() => {
      fx.sparks({ x: window.innerWidth / 2, y: window.innerHeight * 0.32, power: 3, tone: "ride" });
      fx.flash("ride");
      play("whoosh");
    }, 250);
    return () => window.clearTimeout(t);
  }, [battle.slug]);

  // Claim
  const [claiming, setClaiming] = useState(false);
  const payout = position ? finalPayout(view, position) : 0;
  const claimable = phase.kind === "settled" || phase.kind === "void" ? (position && !position.claimed ? payout : 0) : 0;
  const claim = useCallback(
    async (el: Element | null) => {
      if (!w.address) return w.login();
      setClaiming(true);
      try {
        const ixs = await claimPayoutIxs({ battle, wallet: new PublicKey(w.address) });
        const signature = await w.sendIxs(ixs);
        markClaimed();
        play("win");
        if (el) fx.sparksAt(el, { tone: "gold", power: 3 });
        toast(`CLAIMED ${usd(payout, { cents: true })}`, "gold");
        accept(await syncBattle(battle.slug, w.address, signature));
        void refreshPosition();
      } catch (e) {
        toast(txErrorLabel(e), "fade");
      } finally {
        setClaiming(false);
      }
    },
    [w, battle, payout, markClaimed, accept, refreshPosition],
  );

  const onBet = useCallback(
    (side: "ride" | "fade", el: Element | null) => void flow.bet(side, amount, el),
    [flow, amount],
  );

  const settled = view.status !== "open";
  const wide = useMedia(WIDE);
  const showFunds = w.authenticated && !!w.address && (flow.needsFunds || w.usdcBalance === 0);

  return (
    <div className="mx-auto mb-[calc(var(--tab-h)*-1)] w-full max-w-[1200px] px-4 pt-3 md:px-6 md:pt-6 lg:mb-0 lg:grid lg:grid-cols-[minmax(0,1fr)_392px] lg:gap-8">
      <div className="min-w-0">
        {/* top row */}
        <div className="flex h-10 items-center gap-2">
          <Link
            href="/app"
            onClick={() => play("swipe")}
            className="type-label -ml-2 inline-flex h-10 items-center gap-1 rounded-full pr-3 pl-1 hover:text-fg"
          >
            <IconChevronLeft size={18} /> LIVE
          </Link>
          <div className="ml-auto flex items-center gap-2">
            <LiveBadge battle={view} />
            <ViewerCount slug={view.slug} />
            <button
              type="button"
              aria-label="Share"
              onClick={() => {
                play("whoosh");
                void shareBattle(view, flow.receipt);
              }}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-mute ring-1 ring-line hover:bg-white/5 hover:text-fg"
            >
              <IconShare size={16} />
            </button>
          </div>
        </div>

        {/* who + what */}
        <header className="mt-3 md:mt-5">
          <KolLine battle={view} size={44} />
          <CallQuote text={view.call_text} lines={4} quoted={!isRolling(view)} className="mt-4 text-[17px] leading-[1.35] md:text-[19px]" />
          {view.tweet_url && <PostInline id={view.tweet_id} url={view.tweet_url} />}
          <TargetLine
            battle={view}
            as="h1"
            srPrefix={view.kol_handle ? `@${view.kol_handle}:` : undefined}
            className="mt-5 text-[clamp(30px,9vw,52px)]"
          />
          <div className="mt-4 flex items-start justify-between gap-4">
            <LivePrice battle={view} size="lg" />
            <PhaseClock battle={view} size="lg" sound align="right" />
          </div>
        </header>

        {/* chart + overlays */}
        <section className="relative mt-5 overflow-hidden rounded-card">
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
            variant="full"
            className="relative h-[240px] w-full md:h-[320px]"
          />
          <div className="pointer-events-none absolute inset-x-3 top-3 z-10">
            <BetAlerts slug={view.slug} />
          </div>
          <AnimatePresence>
            {settled && (
              <motion.div
                ref={stampRef}
                className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-ink/35"
                initial={{ opacity: slam ? 0 : 1 }}
                animate={{ opacity: 1 }}
              >
                <Stamp battle={view} slam={slam} />
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {/* the tug of war */}
        <section className="mt-6" aria-label="Pools">
          <TugBar ride={view.ride_pool} fade={view.fade_pool} impact={impact} />
          <PoolRow battle={view} className="mt-4" />
        </section>

        <PositionCard battle={view} position={position} className="mt-6" />

        <section className="mt-6">
          <AiRead slug={view.slug} variant="full" status={view.status} rolling={isRolling(view)} />
        </section>

        {!wide && (
          <section className="mt-6">
            <ChatPanel slug={view.slug} variant="panel" />
          </section>
        )}

        <div className="mt-6 flex justify-end">
          <SolscanLink address={view.address} />
        </div>

        <div aria-hidden className="h-6 lg:h-16" />
      </div>

      {/* action dock: sticky thumb zone on phones (sticky, not fixed: the shell shakes), rail on desktop */}
      <aside data-dock className="contents lg:sticky lg:top-[calc(var(--top-h)+24px)] lg:block lg:self-start">
        <div className="sticky bottom-0 z-40 -mx-4 border-t border-line-2 bg-ink/90 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),12px)] backdrop-blur-2xl md:-mx-6 md:px-6 lg:static lg:mx-0 lg:rounded-card lg:border lg:bg-ink-1/80 lg:p-5">
          <div className="mx-auto max-w-[560px] lg:max-w-none">
            <Dock
              battle={view}
              phase={phase.kind}
              stake={{ choice, amount, choose }}
              flow={flow}
              onBet={onBet}
              claimable={claimable}
              claiming={claiming}
              onClaim={claim}
              showFunds={showFunds}
              claimed={!!position?.claimed}
            />
          </div>
        </div>
        {wide && (
          <div className="mt-5">
            <ChatPanel slug={view.slug} variant="panel" />
          </div>
        )}
      </aside>
    </div>
  );
}

function Dock({
  battle,
  phase,
  stake,
  flow,
  onBet,
  claimable,
  claiming,
  onClaim,
  showFunds,
  claimed,
}: {
  battle: BattleRow;
  phase: ReturnType<typeof phaseOf>["kind"];
  stake: { choice: ReturnType<typeof useStake>[0]; amount: number; choose: ReturnType<typeof useStake>[2] };
  flow: ReturnType<typeof useBet>;
  onBet: (side: "ride" | "fade", el: Element | null) => void;
  claimable: number;
  claiming: boolean;
  onClaim: (el: Element | null) => void;
  showFunds: boolean;
  claimed: boolean;
}) {
  const w = useFadeWallet();
  const router = useRouter();
  const claimRef = useRef<HTMLSpanElement>(null);

  if (phase === "settled" || phase === "void") {
    if (claimable > 0) {
      return (
        <span ref={claimRef} className="block">
          <EchoButton
            tone="gold"
            size="xl"
            className="w-full"
            echoLabel="CLAIM"
            disabled={claiming}
            onClick={() => onClaim(claimRef.current)}
          >
            {claiming ? "CLAIMING…" : phase === "void" ? "CLAIM REFUND" : "CLAIM"}
            {!claiming && <Num value={claimable} format="usdCents" className="text-[17px]" />}
          </EchoButton>
        </span>
      );
    }
    return (
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="type-label">{claimed ? "PAID OUT" : "SETTLED"}</span>
          <span
            className={cn(
              "type-display truncate text-[17px]",
              battle.status === "void" ? "text-chrome" : battle.outcome === "ride" ? "text-ride" : "text-fade",
            )}
          >
            {resultLabel(battle)}
          </span>
        </div>
        <EchoButton
          tone="chrome"
          size="lg"
          className="px-6!"
          onClick={() => {
            play("swipe");
            router.push("/app");
          }}
        >
          NEXT BATTLE
        </EchoButton>
      </div>
    );
  }

  if (phase === "locked" || phase === "settling") {
    return (
      <div className="flex items-center justify-between gap-3 py-1">
        <div className="flex flex-col gap-1.5">
          <span className="type-label text-fade">BETS CLOSED</span>
          <span className="type-display text-[15px] text-fg">POT LOCKED</span>
        </div>
        <PhaseClock battle={battle} size="md" align="right" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      <StakePills choice={stake.choice} onChoose={stake.choose} balance={w.usdcBalance} />
      <AnimatePresence initial={false}>
        {showFunds && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
            <FundsButton />
          </motion.div>
        )}
      </AnimatePresence>
      <BetButtons
        battle={battle}
        amount={stake.amount}
        pending={flow.pending}
        onBet={onBet}
        burst={flow.burst}
        burstSide={flow.receipt?.side ?? null}
        disabled={!w.enabled}
      />
      <ReceiptLine receipt={flow.receipt} battle={battle} />
    </div>
  );
}
