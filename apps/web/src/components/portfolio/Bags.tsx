"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { TargetLine } from "@/components/battle/parts";
import { TugBar } from "@/components/battle/TugBar";
import { useCreateSheet } from "@/components/create/CreateContext";
import { EchoButton } from "@/components/ui/EchoButton";
import { Num } from "@/components/ui/Num";
import { cn } from "@/lib/cn";
import { pot } from "@/lib/data/shape";
import { countdown, mult } from "@/lib/format";
import { play } from "@/lib/hooks/sound";
import { useNow } from "@/lib/hooks/useNow";
import { useBags } from "@/lib/portfolio/hooks";
import type { BagItem } from "@/lib/portfolio/types";
import type { BattleRow } from "@/lib/types";
import { multipliers } from "@/lib/wallet/math";
import { SectionHead } from "./Rows";

const CARD = "relative flex h-[148px] w-[232px] shrink-0 snap-start flex-col overflow-hidden rounded-[18px] p-3.5 ring-1";

function TagChip({ tag }: { tag: string }) {
  return <span className="type-label rounded-full bg-white/[0.06] px-2 py-1 text-[9.5px] text-fg/80 ring-1 ring-line">{tag}</span>;
}

/** One-line clock for small cards: CLOSES 00:10:42 while betting, then ENDS 00:04:10. */
function MiniClock({ battle }: { battle: Pick<BattleRow, "close_at" | "expiry_at"> }) {
  const now = useNow();
  if (!now) return null;
  const close = Date.parse(battle.close_at);
  const expiry = Date.parse(battle.expiry_at);
  const betting = now < close;
  const left = Math.max(0, ((betting ? close : expiry) - now) / 1000);
  return (
    <span className="flex items-baseline gap-1.5 whitespace-nowrap">
      <span className="type-label text-[9px]">{betting ? "CLOSES" : "ENDS"}</span>
      <span className={cn("num text-[12px]", left <= 60 ? "text-fade" : "text-fg")}>{countdown(left)}</span>
    </span>
  );
}

function BattleCard({ item }: { item: Extract<BagItem, { kind: "battle" }> }) {
  const b = item.battle;
  const m = multipliers(b.ride_pool, b.fade_pool);
  return (
    <Link
      href={item.href}
      onClick={() => play("whoosh")}
      className={cn(CARD, "bg-ink-1/80 ring-line transition-[background-color,box-shadow] hover:bg-ink-2/80 hover:ring-line-2")}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5">
          <span className="relative flex size-1.5">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-fade opacity-70" />
            <span className="relative inline-flex size-1.5 rounded-full bg-fade" />
          </span>
          <span className="type-label text-[9.5px] text-fg">LIVE</span>
        </span>
        <TagChip tag={item.tag} />
      </div>
      <TargetLine battle={b} className="mt-2.5 truncate text-[19px] text-fg" />
      <span className="mt-1 flex items-baseline justify-between gap-2">
        <span className="truncate text-[12px] text-mute">{b.kol_handle ? `@${b.kol_handle}` : " "}</span>
        {pot(b) > 0 && (
          <span className="num shrink-0 text-[10.5px]">
            <span className="text-ride">{mult(m.ride)}</span>
            <span className="text-dim">/</span>
            <span className="text-fade">{mult(m.fade)}</span>
          </span>
        )}
      </span>
      <TugBar ride={b.ride_pool} fade={b.fade_pool} size="mini" className="mt-auto" />
      <div className="mt-2 flex items-baseline justify-between gap-2">
        <span className="flex items-baseline gap-1.5">
          <span className="type-label text-[9.5px] text-gold/80">POT</span>
          <Num value={pot(b)} format="usd" className="text-[13px] font-semibold text-gold" />
        </span>
        <MiniClock battle={b} />
      </div>
    </Link>
  );
}

function ReelCard({ item }: { item: Extract<BagItem, { kind: "reel" }> }) {
  const r = item.reel;
  return (
    <Link
      href={item.href}
      onClick={() => play("whoosh")}
      className={cn(CARD, "bg-[linear-gradient(160deg,rgb(255_255_255/0.06),rgb(255_255_255/0.015))] ring-line hover:ring-line-2")}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="type-label text-[9.5px] text-fg">KALSHI</span>
        <TagChip tag={item.tag} />
      </div>
      <span className="type-display mt-2.5 line-clamp-2 text-[15px] leading-[1.05] text-fg">{r.hook || r.title}</span>
      <span className="mt-1 line-clamp-1 text-[11.5px] text-mute">{r.title}</span>
      <div className="mt-auto flex items-end justify-between gap-2">
        <span className="flex items-baseline gap-2">
          <span className="num text-[13px] font-semibold text-ride">YES {Math.round(r.yes_price)}¢</span>
          <span className="num text-[13px] font-semibold text-fade">NO {Math.round(r.no_price)}¢</span>
        </span>
        {r.volume_24h > 0 && (
          <span className="num text-[10.5px] text-mute">
            <Num value={r.volume_24h} format="int" className="text-fg/80" /> 24H
          </span>
        )}
      </div>
    </Link>
  );
}

function CallCard({ item }: { item: Extract<BagItem, { kind: "call" }> }) {
  const { openWith } = useCreateSheet();
  return (
    <div className={cn(CARD, "items-start bg-ink-1/60 ring-line")}>
      <TagChip tag={item.tag} />
      <span className="type-display mt-3 text-[19px] leading-none text-fg">{item.tag}</span>
      <span className="type-label mt-1.5 text-[9.5px]">NOTHING LIVE YET</span>
      <EchoButton tone="ride" size="sm" className="mt-auto" onClick={() => openWith({ asset: item.tag })} echoLabel="CALL IT">
        CALL IT
      </EchoButton>
    </div>
  );
}

function SkeletonCard() {
  return <div className={cn(CARD, "animate-pulse bg-white/[0.03] ring-line")} />;
}

/** LIVE ACTION FOR YOUR BAGS: horizontal, snap-scrolling cards for live battles + Kalshi reels on these tags. */
export function BagsCarousel({
  tags,
  title = "LIVE ACTION FOR YOUR BAGS",
  compact = false,
  className,
}: {
  tags: readonly string[];
  title?: string | null;
  compact?: boolean;
  className?: string;
}) {
  const items = useBags(tags);
  if (!tags.length || (items && !items.length)) return null;
  return (
    <section className={className} aria-label={title ?? "Live action"}>
      {title && <SectionHead label={title} right={items ? <span className="num text-[11px] text-mute">{items.length}</span> : null} />}
      <div
        className={cn(
          "-mx-5 flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-px-5 px-5 pb-1 [scrollbar-width:none] md:-mx-0 md:scroll-px-0 md:px-0 [&::-webkit-scrollbar]:hidden",
          title && "mt-3",
          compact && "pb-3",
        )}
      >
        {items
          ? items.map((item, i) => (
              <motion.div
                key={`${item.kind}:${item.kind === "battle" ? item.battle.slug : item.kind === "reel" ? item.reel.ticker : item.tag}`}
                initial={{ opacity: 0, x: 18 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ type: "spring", stiffness: 420, damping: 34, delay: Math.min(i, 6) * 0.035 }}
                className="snap-start"
              >
                {item.kind === "battle" ? (
                  <BattleCard item={item} />
                ) : item.kind === "reel" ? (
                  <ReelCard item={item} />
                ) : (
                  <CallCard item={item} />
                )}
              </motion.div>
            ))
          : [0, 1, 2].map((i) => <SkeletonCard key={i} />)}
      </div>
    </section>
  );
}
