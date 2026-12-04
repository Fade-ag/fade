"use client";

import Link from "next/link";
import { useReducedMotion } from "motion/react";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { price, usd } from "@/lib/format";
import { verb, who } from "@/lib/live/shape";
import { useTicker, type BattleMeta, type TickerItem } from "@/lib/live/useTicker";

/**
 * Global tape of the latest bets and settlements, scrolling right to left. Fills its
 * parent's height (made for the 28px strip under the top bar). New items join at the next
 * loop so the scroll never jumps. Renders nothing without data.
 */
export function LiveTicker({ className }: { className?: string }) {
  const { items } = useTicker();
  const reduce = useReducedMotion();
  // What the running loop shows: the first fill at once (state adjusted during render), later
  // changes at the next loop iteration (the handler below closes over the latest items).
  // Reduced motion has no loop, so it always shows the latest items.
  const [looped, setLooped] = useState<TickerItem[]>([]);
  if (!reduce && !looped.length && items.length) setLooped(items);
  const shown = reduce ? items : looped.length ? looped : items;

  // No empty state on purpose: with no bets the strip renders nothing and the
  // TopBar wrapper (`empty:hidden`) collapses. No "NO BETS YET" banner.
  if (!shown.length) return null;

  const run = (copy: number) =>
    shown.map((item) => <Item key={`${copy}:${item.id}`} item={item} hidden={copy > 0} />);

  return (
    <div
      className={cn(
        "relative flex h-full items-center overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_24px,black_calc(100%-24px),transparent)]",
        className,
      )}
    >
      <style href="fade-live-ticker" precedence="default">
        {"@keyframes fade-live-ticker{from{transform:translate3d(0,0,0)}to{transform:translate3d(-50%,0,0)}}"}
      </style>
      <div
        className="flex w-max items-center will-change-transform hover:[animation-play-state:paused]"
        style={reduce ? undefined : { animation: `fade-live-ticker ${Math.max(24, shown.length * 5)}s linear infinite` }}
        onAnimationIteration={() => setLooped(items)}
      >
        {run(0)}
        {!reduce && run(1)}
      </div>
    </div>
  );
}

function target(meta: BattleMeta) {
  return `${meta.asset} ${meta.direction === "above" ? ">" : "<"} ${price(meta.target)}`;
}

function Item({ item, hidden }: { item: TickerItem; hidden: boolean }) {
  const body =
    item.kind === "bet" ? (
      <>
        <span className="num text-fg/80">{who(item.wallet)}</span>
        <span className={cn("type-display text-[10px] tracking-[0.05em]", item.side === "ride" ? "text-ride" : "text-fade")}>
          {verb(item.side)}
        </span>
        <span className={cn("num", item.amount >= 500 ? "text-gold" : "text-fg")}>{usd(item.amount)}</span>
        {item.meta && <span className="num text-dim">{item.meta.kol ? `@${item.meta.kol.toUpperCase()}` : target(item.meta)}</span>}
      </>
    ) : (
      <>
        {item.meta.kol && <span className="num text-fg/80">@{item.meta.kol.toUpperCase()}</span>}
        <span className="num text-mute">{target(item.meta)}</span>
        <span
          className={cn(
            "type-display text-[10px] tracking-[0.05em]",
            item.void ? "text-mute" : item.outcome === "ride" ? "text-ride" : "text-fade",
          )}
        >
          {item.void ? "VOID" : item.outcome === "ride" ? "PRINTED" : "GOT REKT"}
        </span>
        {!item.void && item.pot > 0 && <span className="num text-dim">{usd(item.pot, { compact: true })} POT</span>}
      </>
    );
  return (
    <Link
      href={`/b/${item.slug}`}
      prefetch={false}
      aria-hidden={hidden || undefined}
      tabIndex={hidden ? -1 : undefined}
      className="flex shrink-0 items-center gap-1.5 px-4 text-[11px] leading-none whitespace-nowrap transition-opacity hover:opacity-80"
    >
      <span aria-hidden className="mr-1 h-1 w-1 rotate-45 bg-line-2" />
      {body}
    </Link>
  );
}
