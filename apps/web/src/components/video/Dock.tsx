"use client";

import { useCallback, useState } from "react";
import { useCreateSheet } from "@/components/create/CreateContext";
import { ChangePct, Flash } from "@/components/portfolio/Rows";
import { compactCount, closeLabel } from "@/components/reels/format";
import { EchoButton } from "@/components/ui/EchoButton";
import { Num } from "@/components/ui/Num";
import { openLogin } from "@/lib/auth/store";
import { cn } from "@/lib/cn";
import { fx } from "@/lib/fx";
import { play } from "@/lib/hooks/sound";
import { usePrice } from "@/lib/hooks/usePrices";
import { toast } from "@/lib/hooks/useToast";
import { ActionError, addToWatchlist } from "@/lib/portfolio/hooks";
import { isBattleAsset } from "@/lib/portfolio/tags";
import { usePythQuotes } from "@/lib/quotes/usePythQuotes";
import { kindOf, tickerOf, type PythQuote } from "@/lib/quotes/types";
import { liveHref } from "@/lib/reels/href";
import { openKalshiSheet, type KalshiSide } from "@/lib/reels/sheet";
import { useMarket } from "@/lib/reels/useMarket";
import type { Asset } from "@/lib/types";
import { battleAssetOfSymbol, tagForSymbol } from "@/lib/video/pair";
import type { VideoMarket, VideoReelRow } from "@/lib/video/types";

/**
 * The bottom dock under a clip: its pair, live. Kalshi = ticking YES/NO, a side opens the
 * Kalshi sheet (TRADE ON KALSHI). Ticker = live price + 24h change, and one way in: the live
 * battle on it, else a new battle on it, else the watchlist. Sources are named on every number.
 */
/** `compact` (video reels): no detail rows, so the Short above gets the height. */
export function PairDock({
  video,
  active,
  near,
  compact = false,
  className,
}: {
  video: VideoReelRow;
  active: boolean;
  near: boolean;
  compact?: boolean;
  className?: string;
}) {
  if (video.pair_kind === "kalshi" && video.market) return <KalshiDock market={video.market} active={active} compact={compact} className={className} />;
  if (video.pair_kind === "ticker")
    return <TickerDock symbol={video.pair_ref} battleSlug={video.battle_slug ?? null} active={active} near={near} compact={compact} className={className} />;
  return null;
}

const PILL = "type-display inline-flex h-6 shrink-0 items-center rounded-full border border-line-2 bg-ink-1/70 px-2.5 text-[9.5px] tracking-[0.08em] text-chrome";

/** Tiny source note under a number: ODDS FROM KALSHI, PRICE FROM PYTH… */
export function SourceNote({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn("num text-[9.5px] tracking-[0.08em] text-dim", className)}>{children}</span>;
}

// ---------------------------------------------------------------- Kalshi

/** `compact` drops the question line, the split bar and the source row (the KALSHI pill names the source). */
export function KalshiDock({
  market: stored,
  active,
  compact = false,
  className,
}: {
  market: VideoMarket;
  active: boolean;
  compact?: boolean;
  className?: string;
}) {
  const { market } = useMarket(active ? stored.ticker : null);
  const yes = market?.yes_price ?? stored.yes_price;
  const no = market?.no_price ?? stored.no_price;
  const mid = Math.max(0, Math.min(100, (yes + (100 - no)) / 2));
  const hook = market?.hook ?? stored.hook;
  const vol = market?.volume_24h ?? stored.volume_24h;
  const closes = closeLabel(market?.close_time ?? stored.close_time);

  const pick = useCallback(
    (side: KalshiSide, el: Element | null) => {
      play("chip");
      fx.sparksAt(el, { tone: side === "yes" ? "ride" : "fade", power: 1 });
      openKalshiSheet({
        ticker: stored.ticker,
        side,
        preview: { title: stored.title, hook, yes_price: yes, no_price: no, kalshi_url: stored.kalshi_url, close_time: stored.close_time, volume_24h: vol },
      });
    },
    [stored, hook, yes, no, vol],
  );

  return (
    <div className={cn("relative", className)}>
      <button type="button" onClick={(e) => pick("yes", e.currentTarget)} className="block w-full text-left" aria-label={`Kalshi market: ${stored.title}`}>
        <span className="flex items-center gap-2">
          <span className={PILL}>KALSHI</span>
          <span className="type-display min-w-0 flex-1 truncate text-[14px] leading-none text-fg">{hook}</span>
          {closes && <span className="num shrink-0 text-[10px] tracking-[0.04em] text-dim">{closes}</span>}
        </span>
        {!compact && <span className="mt-1.5 block truncate text-[12px] leading-snug text-mute">{stored.title}</span>}
        <span className="mt-2 flex items-end justify-between px-0.5">
          <span className="flex items-baseline gap-1.5">
            <span className="type-label text-[10px] text-ride/80">YES</span>
            <span className="num text-[24px] leading-none text-ride [text-shadow:0_0_20px_rgb(184_255_44/0.4)]">
              <Num value={yes} format="int" />¢
            </span>
          </span>
          <span className="flex items-baseline gap-1.5">
            <span className="num text-[24px] leading-none text-fade [text-shadow:0_0_20px_rgb(255_46_91/0.4)]">
              <Num value={no} format="int" />¢
            </span>
            <span className="type-label text-[10px] text-fade/80">NO</span>
          </span>
        </span>
        {!compact && (
          <span className="mt-2 flex h-1 overflow-hidden rounded-full bg-ink-2" aria-hidden>
            <span className="h-full bg-ride transition-[width] duration-700 ease-out" style={{ width: `${mid}%` }} />
            <span className="h-full flex-1 bg-fade" />
          </span>
        )}
      </button>
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <EchoButton tone="ride" size="md" className="w-full px-2" onClick={(e) => pick("yes", e.currentTarget)} aria-label={`Ride: YES at ${yes} cents on Kalshi`}>
          RIDE (YES)
        </EchoButton>
        <EchoButton tone="fade" size="md" className="w-full px-2" onClick={(e) => pick("no", e.currentTarget)} aria-label={`Fade: NO at ${no} cents on Kalshi`}>
          FADE (NO)
        </EchoButton>
      </div>
      {!compact && (
        <div className="mt-1.5 flex h-3.5 items-center justify-between px-0.5">
          <SourceNote>ODDS FROM KALSHI</SourceNote>
          {vol > 0 && <SourceNote>VOL 24H {compactCount(vol)}</SourceNote>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- ticker

/** Whose price this is, never mislabeled: Pyth's feed, or the xStock's price on Jupiter. */
export function priceSource(q: PythQuote | undefined, ticker: string): string {
  return q?.source === "xstock" ? `${ticker}x PRICE VIA JUPITER` : "PRICE FROM PYTH";
}

/** One live quote: battle assets tick on the 2 s battle feed, the rest on the shared 5 s Pyth poller. */
export function useDockQuote(symbol: string, on: boolean): { q: PythQuote | undefined; price: number | null } {
  const quotes = usePythQuotes(on ? [symbol] : []);
  const q = quotes[symbol];
  const asset = battleAssetOfSymbol(symbol) as Asset | null;
  const fast = usePrice(on && asset ? asset : null);
  return { q, price: asset ? (fast ?? q?.price ?? null) : (q?.price ?? null) };
}

export function TickerDock({
  symbol,
  battleSlug,
  active,
  near,
  compact = false,
  className,
}: {
  symbol: string;
  battleSlug: string | null;
  active: boolean;
  near: boolean;
  /** The price source moves up beside the ticker and the source row goes. */
  compact?: boolean;
  className?: string;
}) {
  const { q, price } = useDockQuote(symbol, active || near);
  const ticker = tickerOf(symbol);
  const name = q?.name && q.name.toUpperCase() !== ticker ? q.name : null;
  const closed = q?.market === "closed";

  return (
    <div className={cn("relative", className)}>
      <div className="flex items-center gap-2">
        <span className={PILL}>{ticker}</span>
        {compact
          ? price != null && <SourceNote className="min-w-0 flex-1 truncate">{priceSource(q, ticker)}</SourceNote>
          : name && <span className="min-w-0 flex-1 truncate text-[12px] text-mute">{name}</span>}
        {closed && <span className="type-label ml-auto shrink-0 rounded-full bg-white/[0.05] px-1.5 py-1 text-[9px] text-mute ring-1 ring-line">MARKET CLOSED</span>}
      </div>
      {price != null && (
        <div className="mt-2.5 flex items-baseline justify-between px-0.5">
          <Flash value={price}>
            <Num value={price} format="price" className="text-[30px] leading-none text-fg" />
          </Flash>
          <ChangePct value={q?.change24hPct ?? null} className="text-[15px]" />
        </div>
      )}
      <TickerAction symbol={symbol} ticker={ticker} battleSlug={battleSlug} className="mt-3" />
      {price != null && !compact && (
        <div className="mt-1.5 flex h-3.5 items-center justify-between px-0.5">
          <SourceNote>{priceSource(q, ticker)}</SourceNote>
          {q?.market === "24/7" && <SourceNote>24/7</SourceNote>}
        </div>
      )}
    </div>
  );
}

/**
 * The way in from a ticker, never a dead end: the live battle on it; else a new battle on
 * it (battle assets); else the watchlist (US stocks); else the LIVE feed on its tag.
 */
export function TickerAction({
  symbol,
  ticker,
  battleSlug,
  size = "md",
  className,
}: {
  symbol: string;
  ticker: string;
  battleSlug: string | null;
  size?: "sm" | "md";
  className?: string;
}) {
  const { openWith } = useCreateSheet();
  const [watch, setWatch] = useState<"idle" | "busy" | "done">("idle");
  const asset = battleAssetOfSymbol(symbol);

  if (battleSlug) {
    return (
      <EchoButton tone="chrome" size={size} href={`/b/${battleSlug}`} onClick={() => play("whoosh")} className={cn("w-full", className)}>
        JOIN THE {ticker} BATTLE
      </EchoButton>
    );
  }
  if (asset && isBattleAsset(asset)) {
    return (
      <EchoButton tone="ride" size={size} onClick={() => openWith({ asset })} className={cn("w-full", className)}>
        START A BATTLE ON {ticker}
      </EchoButton>
    );
  }
  if (kindOf(symbol) === "equity") {
    if (watch === "done") {
      return (
        <EchoButton tone="ghost" size={size} href="/portfolio" className={cn("w-full", className)}>
          {ticker} IS ON YOUR WATCHLIST
        </EchoButton>
      );
    }
    const add = async () => {
      setWatch("busy");
      try {
        await addToWatchlist(ticker);
        play("chip");
        setWatch("done");
        toast(`${ticker} ADDED TO WATCHLIST`, "ride", { href: "/portfolio" });
      } catch (e) {
        setWatch("idle");
        const msg = e instanceof ActionError ? e.message : "COULD NOT ADD. TRY AGAIN";
        if (msg === "SIGN IN FIRST") openLogin();
        toast(msg, "fade");
      }
    };
    return (
      <EchoButton tone="ghost" size={size} disabled={watch === "busy"} onClick={() => void add()} className={cn("w-full", className)}>
        ADD {ticker} TO WATCHLIST
      </EchoButton>
    );
  }
  const tag = tagForSymbol(symbol);
  return (
    <EchoButton tone="ghost" size={size} href={liveHref(tag)} onClick={() => play("whoosh")} className={cn("w-full", className)}>
      {tag ? `MORE ON #${tag}` : "BACK TO LIVE"}
    </EchoButton>
  );
}
