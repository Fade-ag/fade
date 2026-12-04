"use client";

import { AnimatePresence, motion } from "motion/react";
import { useId, useRef } from "react";
import { EchoButton } from "@/components/ui/EchoButton";
import { Num } from "@/components/ui/Num";
import { IconShare } from "@/components/app/Icons";
import { cn } from "@/lib/cn";
import { usd } from "@/lib/format";
import { play } from "@/lib/hooks/sound";
import { useFaucet } from "@/lib/hooks/useFaucet";
import { STAKES, type StakeChoice } from "@/lib/hooks/useStake";
import type { BetStage, Receipt } from "@/lib/hooks/useBet";
import type { BattleRow, SideName } from "@/lib/types";
import { projectedPayout } from "@/lib/wallet/sdk";
import { shareBattle } from "./share";

/** $10 · $25 · $100 · $500 · MAX */
export function StakePills({
  choice,
  onChoose,
  balance,
  size = "md",
  className,
}: {
  choice: StakeChoice;
  onChoose: (c: StakeChoice) => void;
  balance: number | null;
  size?: "sm" | "md";
  className?: string;
}) {
  const id = useId();
  return (
    <div role="radiogroup" aria-label="Bet size" className={cn("grid grid-cols-5 gap-1 rounded-[14px] bg-white/[0.04] p-1 ring-1 ring-line", className)}>
      {STAKES.map((s) => {
        const active = s === choice;
        const disabled = s === "max" && !(balance && balance > 0);
        return (
          <button
            key={String(s)}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            onClick={(e) => {
              e.stopPropagation();
              if (!active) play("tick");
              onChoose(s);
            }}
            className={cn(
              "relative rounded-[10px] font-semibold transition-colors disabled:opacity-30",
              size === "sm" ? "h-8 text-[12px]" : "h-10 text-[13.5px]",
              active ? "text-ink" : "text-mute hover:text-fg",
            )}
          >
            {active && (
              <motion.span
                layoutId={`stake-${id}`}
                className="absolute inset-0 rounded-[10px] bg-[linear-gradient(180deg,#ffffff_0%,#e3e6eb_55%,#c6cbd3_100%)] shadow-[inset_0_1px_0_#fff,0_6px_16px_-8px_rgb(255_255_255/0.55)]"
                transition={{ type: "spring", stiffness: 560, damping: 36 }}
              />
            )}
            <span className={cn("relative", s === "max" ? "type-display text-[10.5px] tracking-[0.06em]" : "num")}>
              {s === "max" ? "MAX" : usd(s)}
            </span>
          </button>
        );
      })}
    </div>
  );
}

const STAGE_LABEL: Record<BetStage, string> = { sign: "SIGN IN WALLET", send: "SENDING" };

/** Side-by-side RIDE / FADE with the WIN projection for the chosen stake. */
export function BetButtons({
  battle,
  amount,
  pending,
  onBet,
  burst,
  burstSide,
  size = "xl",
  disabled,
}: {
  battle: Pick<BattleRow, "ride_pool" | "fade_pool">;
  amount: number;
  pending: { side: SideName; stage: BetStage } | null;
  onBet: (side: SideName, el: Element | null) => void;
  burst?: number;
  burstSide?: SideName | null;
  size?: "lg" | "xl";
  disabled?: boolean;
}) {
  const rideRef = useRef<HTMLSpanElement>(null);
  const fadeRef = useRef<HTMLSpanElement>(null);
  const sides: { side: SideName; ref: React.RefObject<HTMLSpanElement | null> }[] = [
    { side: "ride", ref: rideRef },
    { side: "fade", ref: fadeRef },
  ];
  return (
    <div className="grid grid-cols-2 gap-2">
      {sides.map(({ side, ref }) => {
        const win = projectedPayout(battle.ride_pool, battle.fade_pool, side, amount);
        const mine = pending?.side === side;
        return (
          <span key={side} ref={ref} className="block">
            <EchoButton
              tone={side}
              size={size}
              className="w-full px-3!"
              echoLabel={side === "ride" ? "RIDE" : "FADE"}
              burstKey={burstSide === side ? burst : undefined}
              disabled={disabled || (pending != null && !mine)}
              aria-busy={mine}
              onClick={(e) => {
                e.stopPropagation();
                if (!pending) onBet(side, ref.current);
              }}
            >
              <span className="flex flex-col items-center leading-none">
                <span className="relative">
                  {side === "ride" ? "RIDE" : "FADE"}
                  {mine && (
                    <motion.span
                      className="absolute -right-3 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-current"
                      animate={{ opacity: [1, 0.2, 1] }}
                      transition={{ duration: 0.8, repeat: Infinity }}
                    />
                  )}
                </span>
                <span className={cn("mt-1.5 font-sans font-semibold tracking-[0.08em] normal-case opacity-75", size === "xl" ? "text-[10.5px]" : "text-[9.5px]")}>
                  {mine ? (
                    STAGE_LABEL[pending.stage]
                  ) : (
                    <>
                      WIN <Num value={amount > 0 ? win : 0} format="usdCents" className="font-semibold" />
                    </>
                  )}
                </span>
              </span>
            </EchoButton>
          </span>
        );
      })}
    </div>
  );
}

/** "YOU RODE $25 · WIN $46.20" + SHARE RECEIPT */
export function ReceiptLine({
  receipt,
  battle,
  className,
}: {
  receipt: Receipt | null;
  battle: Pick<BattleRow, "slug" | "kol_handle" | "asset" | "direction" | "target_price">;
  className?: string;
}) {
  return (
    <AnimatePresence initial={false}>
      {receipt && (
        <motion.div
          key={receipt.signature}
          initial={{ opacity: 0, y: 8, height: 0 }}
          animate={{ opacity: 1, y: 0, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ type: "spring", stiffness: 420, damping: 34 }}
          className={cn("overflow-hidden", className)}
        >
          <div className="flex items-center justify-between gap-3 pt-2.5">
            <span className="type-label truncate text-[10.5px]">
              <span className={receipt.side === "ride" ? "text-ride" : "text-fade"}>
                YOU {receipt.side === "ride" ? "RODE" : "FADED"} {usd(receipt.amount)}
              </span>
              <span className="text-dim"> · </span>
              <span className="text-gold">WIN {usd(receipt.win, { cents: true })}</span>
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                play("whoosh");
                void shareBattle(battle, receipt);
              }}
              className="type-label inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[10px] text-fg ring-1 ring-line-2 hover:bg-white/5"
            >
              <IconShare size={13} /> SHARE RECEIPT
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Inline GET TEST USDC for wallets without enough tUSDC. */
export function FundsButton({ className, size = "md" }: { className?: string; size?: "sm" | "md" }) {
  const faucet = useFaucet();
  return (
    <EchoButton
      tone="gold"
      size={size}
      className={cn("w-full", className)}
      disabled={faucet.pending}
      onClick={(e) => {
        e.stopPropagation();
        void faucet.claim();
      }}
    >
      {faucet.pending ? "MINTING…" : "GET TEST USDC"}
    </EchoButton>
  );
}
