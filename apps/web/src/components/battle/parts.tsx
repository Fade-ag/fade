"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { Avatar } from "@/components/app/Avatar";
import { IconBolt, VerifiedTick } from "@/components/app/Icons";
import { Num } from "@/components/ui/Num";
import { XPostButton } from "@/components/video/TweetSheet";
import { cn } from "@/lib/cn";
import { shortAddr } from "@/lib/format";
import { dirSymbol, isRolling, leader, pot } from "@/lib/data/shape";
import { usePrice } from "@/lib/hooks/usePrices";
import type { BattleRow } from "@/lib/types";
import { multipliers } from "@/lib/wallet/sdk";
import { PythBadge } from "./trust";

/** Avatar + @handle (+ tick) linking to the KOL page; a rolling house market shows its 1H BLITZ line instead. */
export function KolLine({
  battle,
  size = 40,
  link = true,
  className,
  sub,
}: {
  battle: Pick<BattleRow, "kol_handle" | "kol_name" | "kol_avatar_url" | "kol_verified" | "creator" | "tweet_url" | "battle_type">;
  size?: number;
  link?: boolean;
  className?: string;
  sub?: React.ReactNode;
}) {
  if (isRolling(battle)) return <BlitzLine size={size} className={className} sub={sub} />;
  const handle = battle.kol_handle;
  const name = (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="truncate text-[15px] font-semibold tracking-[-0.01em] text-fg">
        {handle ? `@${handle}` : shortAddr(battle.creator)}
      </span>
      {battle.kol_verified && <VerifiedTick size={15} className="shrink-0" />}
    </span>
  );
  return (
    <div className={cn("flex min-w-0 items-center gap-3", className)}>
      <Avatar url={battle.kol_avatar_url} handle={handle} size={size} />
      <div className="min-w-0 flex-1">
        {link && handle ? (
          <Link href={`/k/${handle}`} className="block min-w-0 hover:opacity-80" onClick={(e) => e.stopPropagation()}>
            {name}
          </Link>
        ) : (
          name
        )}
        <div className="mt-0.5 flex items-center gap-2">
          {battle.kol_name && <span className="truncate text-[12px] text-mute">{battle.kol_name}</span>}
          {battle.tweet_url && <XPostButton url={battle.tweet_url} />}
          {sub}
        </div>
      </div>
    </div>
  );
}

/** A rolling house market in the KOL line's place: gold bolt where the avatar goes, the 1H BLITZ badge for the handle. */
function BlitzLine({ size, className, sub }: { size: number; className?: string; sub?: React.ReactNode }) {
  return (
    <div className={cn("flex min-w-0 items-center gap-3", className)}>
      <span
        aria-hidden
        className="inline-flex shrink-0 items-center justify-center rounded-full bg-ink-3 text-gold ring-1 ring-gold/40 shadow-[0_0_18px_-6px_rgb(245_197_66/0.6)]"
        style={{ width: size, height: size }}
      >
        <IconBolt size={Math.round(size * 0.48)} />
      </span>
      <div className="min-w-0 flex-1">
        <span className="type-display inline-flex h-[22px] items-center rounded-full bg-gold px-2.5 text-[9.5px] tracking-[0.08em] text-ink shadow-[0_0_18px_-4px_rgb(245_197_66/0.75),inset_0_1px_0_rgb(255_255_255/0.55)]">
          1H BLITZ
        </span>
        <div className="mt-0.5 flex items-center gap-2">
          <span className="truncate text-[12px] text-mute">Rolls every hour</span>
          {sub}
        </div>
      </div>
    </div>
  );
}

/**
 * The call itself, quoted. A lime→crimson rule marks it as someone else's words. A rolling house market's
 * title is nobody's words: `quoted={false}` drops the quote marks and the rule.
 */
export function CallQuote({
  text,
  lines = 2,
  quoted = true,
  className,
}: {
  text: string | null;
  lines?: 2 | 3 | 4;
  quoted?: boolean;
  className?: string;
}) {
  if (!text) return null;
  const clamp = lines === 2 ? "line-clamp-2" : lines === 3 ? "line-clamp-3" : "line-clamp-4";
  if (!quoted) return <p className={cn("text-fg/90 [overflow-wrap:anywhere]", clamp, className)}>{text}</p>;
  return (
    <blockquote className={cn("relative pl-3.5", className)}>
      <span aria-hidden className="absolute inset-y-0.5 left-0 w-[2px] rounded-full bg-[linear-gradient(180deg,#b8ff2c,#ff2e5b)]" />
      <p className={cn("text-fg/90 [overflow-wrap:anywhere]", clamp)}>“{text}”</p>
    </blockquote>
  );
}

/** "BTC < $58,000" in display type, the direction glyph tinted. */
export function TargetLine({
  battle,
  className,
  as: Tag = "div",
  srPrefix,
}: {
  battle: Pick<BattleRow, "asset" | "direction" | "target_price">;
  className?: string;
  as?: "div" | "h1" | "h2";
  srPrefix?: string;
}) {
  return (
    <Tag className={cn("type-display leading-[0.95] whitespace-nowrap", className)}>
      {srPrefix && <span className="sr-only">{srPrefix} </span>}
      <span>{battle.asset}</span>
      <span className="mx-[0.28em] text-mute">{dirSymbol(battle.direction)}</span>
      <Num value={battle.target_price} format="price" animate={false} className="font-[inherit] [font-family:inherit]" />
    </Tag>
  );
}

/** Live Pyth price vs the target; color = who is winning right now. */
export function LivePrice({
  battle,
  size = "md",
  className,
}: {
  battle: Pick<BattleRow, "asset" | "direction" | "target_price" | "status" | "settle_price">;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const live = usePrice(battle.asset);
  const final = battle.status !== "open" && battle.settle_price != null;
  const p = final ? battle.settle_price : live;
  const lead = leader(battle.direction, p, battle.target_price);
  const delta = p != null && battle.target_price ? ((p - battle.target_price) / battle.target_price) * 100 : null;
  const tone = lead === "ride" ? "text-ride" : lead === "fade" ? "text-fade" : "text-fg";

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <span className="flex items-center gap-2">
        <span className="type-label">{final ? "SETTLED AT" : `${battle.asset} NOW`}</span>
        <PythBadge asset={battle.asset} live={!final} />
      </span>
      <span className="flex items-baseline gap-2.5">
        {p == null ? (
          <span className={cn("num text-dim", size === "lg" ? "text-[30px] md:text-[34px]" : size === "md" ? "text-[22px]" : "text-[15px]")}>—</span>
        ) : (
          <Num
            value={p}
            format="price"
            className={cn("font-medium transition-colors duration-300", tone, size === "lg" ? "text-[30px] md:text-[34px]" : size === "md" ? "text-[22px]" : "text-[15px]")}
          />
        )}
        {delta != null && (
          <Num value={delta} format="pct" className={cn("text-[12px] transition-colors", tone)} />
        )}
      </span>
      {!final && lead && size !== "sm" && (
        <span className={cn("type-label text-[10px]", tone)}>{lead === "ride" ? "RIDE AHEAD" : "FADE AHEAD"}</span>
      )}
    </div>
  );
}

/** RIDE mult · POT · FADE mult row with bettor counts. */
export function PoolRow({ battle, size = "md", className }: { battle: BattleRow; size?: "sm" | "md"; className?: string }) {
  const m = multipliers(battle.ride_pool, battle.fade_pool);
  const big = size === "md";
  return (
    <div className={cn("grid grid-cols-[1fr_auto_1fr] items-end gap-3", className)}>
      <div className="flex flex-col gap-1">
        <span className="type-label text-ride/80">RIDE</span>
        <Num value={m.ride || 0} format="mult" className={cn("font-semibold text-ride", big ? "text-[22px]" : "text-[15px]")} />
        <span className="num text-[11px] text-mute">
          <Num value={battle.ride_pool} format="usdCompact" /> · <Num value={battle.ride_count} format="int" />
        </span>
      </div>
      <div className="flex flex-col items-center gap-1 pb-0.5">
        <span className="type-label text-gold/80">POT</span>
        <Num
          value={pot(battle)}
          format={pot(battle) >= 10000 ? "usdCompact" : "usd"}
          className={cn("font-semibold text-gold [text-shadow:0_0_18px_rgb(245_197_66/0.45)]", big ? "text-[26px]" : "text-[17px]")}
        />
      </div>
      <div className="flex flex-col items-end gap-1">
        <span className="type-label text-fade/80">FADE</span>
        <Num value={m.fade || 0} format="mult" className={cn("font-semibold text-fade", big ? "text-[22px]" : "text-[15px]")} />
        <span className="num text-[11px] text-mute">
          <Num value={battle.fade_count} format="int" /> · <Num value={battle.fade_pool} format="usdCompact" />
        </span>
      </div>
    </div>
  );
}

/** Pulsing LIVE badge (or the result word once settled). */
export function LiveBadge({ battle, className }: { battle: Pick<BattleRow, "status" | "outcome">; className?: string }) {
  if (battle.status !== "open") {
    const tone = battle.status === "void" ? "text-chrome border-chrome/30" : battle.outcome === "ride" ? "text-ride border-ride/40" : "text-fade border-fade/40";
    return (
      <span className={cn("type-display inline-flex h-6 items-center rounded-full border px-2.5 text-[9.5px] tracking-[0.06em]", tone, className)}>
        {battle.status === "void" ? "VOID" : battle.outcome === "ride" ? "PRINTED" : "GOT REKT"}
      </span>
    );
  }
  return (
    <span className={cn("inline-flex h-6 items-center gap-1.5 rounded-full bg-fade px-2.5 text-white shadow-[0_0_18px_-2px_rgb(255_46_91/0.75)]", className)}>
      <motion.span
        className="h-1.5 w-1.5 rounded-full bg-white"
        animate={{ opacity: [1, 0.3, 1], scale: [1, 0.8, 1] }}
        transition={{ duration: 1.1, repeat: Infinity }}
      />
      <span className="type-display text-[9.5px] tracking-[0.08em]">LIVE</span>
    </span>
  );
}
