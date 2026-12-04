"use client";

import { motion } from "motion/react";
import { Num } from "@/components/ui/Num";
import { cn } from "@/lib/cn";
import type { BattleRow, PositionRow } from "@/lib/types";
import { finalPayout, positionPayouts } from "@/lib/wallet/sdk";

/** Your stakes, and what they pay: projected while live, final once settled. */
export function PositionCard({
  battle,
  position,
  className,
}: {
  battle: BattleRow;
  position: PositionRow | null;
  className?: string;
}) {
  if (!position || position.ride_amount + position.fade_amount <= 0) return null;
  const live = battle.status === "open";
  const { ifRide, ifFade } = positionPayouts(battle.ride_pool, battle.fade_pool, position);
  const final = finalPayout(battle, position);

  return (
    <motion.section
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 380, damping: 32 }}
      className={cn("glass rounded-card p-4", className)}
      aria-label="Your position"
    >
      <div className="flex items-center justify-between">
        <span className="type-label">YOUR POSITION</span>
        {position.claimed && <span className="type-label text-gold">CLAIMED</span>}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Stake label="RIDE" tone="text-ride" stake={position.ride_amount} payout={live ? ifRide : null} />
        <Stake label="FADE" tone="text-fade" stake={position.fade_amount} payout={live ? ifFade : null} />
      </div>
      {!live && (
        <div className="mt-4 flex items-end justify-between border-t border-line pt-3">
          <span className="type-label">{battle.status === "void" ? "REFUND" : final > 0 ? "PAYOUT" : "RESULT"}</span>
          {final > 0 ? (
            <Num value={final} format="usdCents" className="text-[24px] font-semibold text-gold [text-shadow:0_0_18px_rgb(245_197_66/0.4)]" />
          ) : (
            <span className="type-display text-[16px] text-fade">GOT REKT</span>
          )}
        </div>
      )}
    </motion.section>
  );
}

function Stake({ label, tone, stake, payout }: { label: string; tone: string; stake: number; payout: number | null }) {
  return (
    <div className={cn("rounded-[14px] bg-white/[0.03] p-3 ring-1 ring-line", stake <= 0 && "opacity-45")}>
      <div className={cn("type-label text-[10px]", tone)}>{label}</div>
      <Num value={stake} format="usdCents" className="mt-2 block text-[18px] text-fg" />
      {payout != null && stake > 0 && (
        <div className="mt-1.5 flex items-baseline gap-1.5">
          <span className="type-label text-[9.5px]">WINS</span>
          <Num value={payout} format="usdCents" className="text-[13px] text-gold" />
        </div>
      )}
    </div>
  );
}
