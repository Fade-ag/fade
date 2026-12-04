"use client";

import Link from "next/link";
import { Num } from "@/components/ui/Num";
import { cn } from "@/lib/cn";
import { mult } from "@/lib/format";
import { isRolling, pot } from "@/lib/data/shape";
import { play } from "@/lib/hooks/sound";
import type { BattleRow } from "@/lib/types";
import { multipliers } from "@/lib/wallet/math";
import { PhaseClock } from "./Clock";
import { CallQuote, LiveBadge, TargetLine } from "./parts";
import { SolscanLink } from "./trust";
import { TugBar } from "./TugBar";

/** Compact battle tile for lists (KOL pages): target, call, tug bar, pot, clock or result. */
export function BattleCard({ battle, className }: { battle: BattleRow; className?: string }) {
  const m = multipliers(battle.ride_pool, battle.fade_pool);
  const total = pot(battle);
  const final = battle.status !== "open";

  return (
    <div
      className={cn(
        "group relative flex flex-col gap-3 overflow-hidden rounded-card bg-ink-1/70 p-4 ring-1 ring-line transition-[background-color,box-shadow] hover:bg-ink-2/70 hover:ring-line-2",
        className,
      )}
    >
      {/* whole tile opens the battle; the Solscan link sits above this layer */}
      <Link href={`/b/${battle.slug}`} onClick={() => play("whoosh")} aria-label={`Open ${battle.asset} battle`} className="absolute inset-0 z-[1] rounded-card" />
      <div className="flex items-start justify-between gap-3">
        <TargetLine battle={battle} className="min-w-0 truncate text-[21px]" />
        <LiveBadge battle={battle} className="shrink-0" />
      </div>
      <CallQuote text={battle.call_text} lines={2} quoted={!isRolling(battle)} className="text-[13.5px] leading-[1.35]" />
      <TugBar ride={battle.ride_pool} fade={battle.fade_pool} size="mini" />
      <div className="flex items-end justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <span className="flex items-baseline gap-1.5">
            <span className="type-label text-gold/80">POT</span>
            <Num value={total} format="usd" className="text-[15px] font-semibold text-gold" />
          </span>
          {!final && total > 0 && (
            <span className="num text-[11.5px] text-mute">
              <span className="text-ride">{mult(m.ride)}</span>
              <span className="text-dim"> / </span>
              <span className="text-fade">{mult(m.fade)}</span>
            </span>
          )}
        </div>
        {final ? (
          battle.settle_price != null && (
            <span className="flex items-baseline gap-1.5">
              <span className="type-label">SETTLED</span>
              <Num value={battle.settle_price} format="price" animate={false} className="text-[12px] text-fg" />
            </span>
          )
        ) : (
          <PhaseClock battle={battle} size="sm" align="right" />
        )}
      </div>
      <div className="relative z-[2] -mt-1 flex justify-end">
        <SolscanLink address={battle.address} />
      </div>
    </div>
  );
}
