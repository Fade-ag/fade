"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { useCreateSheet } from "@/components/create/CreateContext";
import { ChangePct, Flash } from "@/components/portfolio/Rows";
import { Num } from "@/components/ui/Num";
import { cn } from "@/lib/cn";
import { play } from "@/lib/hooks/sound";
import { usePrices } from "@/lib/hooks/usePrices";
import { usePortfolioSummary } from "@/lib/portfolio/hooks";
import { isBattleAsset } from "@/lib/portfolio/tags";
import { usePythQuotes } from "@/lib/quotes/usePythQuotes";
import { tickerOf, type PythQuote } from "@/lib/quotes/types";
import { liveHref } from "@/lib/reels/href";
import { openKalshiSheet } from "@/lib/reels/sheet";
import { useMarket } from "@/lib/reels/useMarket";
import type { Asset } from "@/lib/types";
import { liveWatchUrl, posterUrls } from "@/lib/video/channels";
import { battleAssetOfSymbol, tagForSymbol } from "@/lib/video/pair";
import type { LiveStream, VideoMarket } from "@/lib/video/types";
import { SourceNote } from "./Dock";
import { ChannelLink, LiveChip, REEL_FRAME, ReelField, WatchLink } from "./parts";
import { useSoundLink, YouTubePlayer } from "./YouTubePlayer";

/**
 * LIVE NEWS: an official 24/7 finance stream through YouTube's player (muted until the header
 * sound switch is tapped), and under it, never on it, our ticking bar: the viewer's portfolio (when
 * signed in and holding something), live prices, and the most traded Kalshi markets.
 * An embed error moves to the next source in `stream.sources`.
 */
export function LiveNewsReel({ stream, active, near, wide }: { stream: LiveStream; active: boolean; near: boolean; wide: boolean }) {
  const sound = useSoundLink();
  const [at, setAt] = useState(0);
  const n = stream.sources.length;
  const i = Math.min(at, Math.max(0, n - 1));
  const src = stream.sources[i] ?? null;
  const next = useCallback(() => setAt((k) => (k < n - 1 ? k + 1 : k)), [n]);
  // Poster: this stream's own thumbnail (the channel form borrows its channel's pinned stream).
  const posterId = src?.videoId ?? stream.sources.find((s) => s.channelId === src?.channelId && s.videoId)?.videoId ?? null;

  return (
    <article className={REEL_FRAME}>
      <ReelField />
      <header className="relative flex h-7 items-center gap-2">
        <LiveChip />
        {src && <ChannelLink channelId={src.channelId} title={src.channelTitle} className="shrink" />}
      </header>

      {src ? (
        <YouTubePlayer
          key={`${i}:${src.videoId ?? src.channelId}`}
          videoId={src.videoId}
          channelId={src.channelId}
          kind="live"
          title={src.title ?? `${src.channelTitle} live`}
          posters={posterId ? posterUrls(posterId, "clip", true) : []}
          watchHref={liveWatchUrl(src)}
          active={active}
          near={near}
          sound={sound}
          host={stream.host}
          onFail={i < n - 1 ? next : undefined}
          className="relative mt-2.5 aspect-video min-h-[200px] w-full shrink-0 ring-1 ring-line-2"
        />
      ) : null}

      {src && (
        <div className="relative mt-2.5 flex items-center gap-3">
          <p className="min-w-0 flex-1 truncate text-[14px] font-semibold tracking-[-0.01em] text-fg">{src.title ?? src.channelTitle}</p>
          <WatchLink href={liveWatchUrl(src)} />
        </div>
      )}

      <LiveBar stream={stream} active={active} near={near} wide={wide} className="relative mt-3 min-h-0 flex-1" />
    </article>
  );
}

// ---------------------------------------------------------------- the ticking bar

const TAPE_CSS =
  "@keyframes fade-video-tape{from{transform:translate3d(0,0,0)}to{transform:translate3d(-50%,0,0)}}";

function LiveBar({ stream, active, near, wide, className }: { stream: LiveStream; active: boolean; near: boolean; wide: boolean; className?: string }) {
  const summary = usePortfolioSummary();
  const on = active || near;
  const quotes = usePythQuotes(on ? stream.symbols : []);
  const assets = useMemo(
    () => stream.symbols.map(battleAssetOfSymbol).filter((a): a is Asset => a != null && isBattleAsset(a)),
    [stream.symbols],
  );
  const fast = usePrices(on ? assets : []);
  const items: { symbol: string; q: PythQuote | undefined; price: number }[] = [];
  for (const s of stream.symbols) {
    const q: PythQuote | undefined = quotes[s];
    const asset = battleAssetOfSymbol(s) as Asset | null;
    const price = asset ? (fast[asset]?.price ?? q?.price ?? null) : (q?.price ?? null);
    if (price != null) items.push({ symbol: s, q, price });
  }
  const xstock = items.some((x) => x.q?.source === "xstock");

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {summary && (
        <Link
          href="/portfolio"
          onClick={() => play("click")}
          className="glass flex items-center gap-3 rounded-[14px] px-3 py-2.5 transition-colors hover:bg-white/[0.04]"
        >
          <span className="type-label text-[10px]">PORTFOLIO</span>
          <Flash value={summary.value} className="ml-auto">
            <Num value={summary.value} format="usdCents" className="text-[17px] leading-none text-fg" />
          </Flash>
          <ChangePct value={summary.dayChangePct} className="text-[12.5px]" />
        </Link>
      )}

      {items.length > 0 && (
        <div className="glass relative overflow-hidden rounded-[14px] [mask-image:linear-gradient(90deg,transparent,#000_6%,#000_94%,transparent)] motion-reduce:overflow-x-auto">
          <style href="fade-video-tape" precedence="default">
            {TAPE_CSS}
          </style>
          <div
            className={cn(
              "flex w-max hover:[animation-play-state:paused] active:[animation-play-state:paused] motion-reduce:[animation:none]",
              active && "[animation:fade-video-tape_var(--tape-s)_linear_infinite]",
            )}
            style={{ ["--tape-s" as string]: `${Math.max(14, items.length * 5)}s` }}
          >
            {[0, 1].map((copy) => (
              <div key={copy} className="flex shrink-0" aria-hidden={copy === 1 || undefined}>
                {items.map((x) => (
                  <TapeItem
                    key={`${copy}:${x.symbol}`}
                    symbol={x.symbol}
                    q={x.q}
                    price={x.price}
                    battleSlug={stream.battles?.[battleAssetOfSymbol(x.symbol) ?? ""] ?? null}
                    hidden={copy === 1}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* short phones keep fewer rows rather than clipping one */}
      {stream.markets.map((m, k) => (
        <MarketRow
          key={m.ticker}
          market={m}
          active={active}
          wide={wide}
          className={cn(k === 2 && "[@media(max-height:800px)]:hidden", k === 1 && "[@media(max-height:700px)]:hidden")}
        />
      ))}

      <div className="flex h-3.5 items-center justify-between px-1">
        {items.length > 0 ? <SourceNote>{xstock ? "PRICES: PYTH · XSTOCKS VIA JUPITER" : "PRICES FROM PYTH"}</SourceNote> : <span />}
        {stream.markets.length > 0 && <SourceNote>ODDS FROM KALSHI</SourceNote>}
      </div>
    </div>
  );
}

/** One price on the tape. Tap: the live battle on it, a new battle (battle assets), or its tag in the LIVE feed. */
function TapeItem({
  symbol,
  q,
  price,
  battleSlug,
  hidden,
}: {
  symbol: string;
  q: PythQuote | undefined;
  price: number;
  battleSlug: string | null;
  hidden: boolean;
}) {
  const { openWith } = useCreateSheet();
  const base = tickerOf(symbol);
  const asset = battleAssetOfSymbol(symbol);
  const body = (
    <>
      <span className="type-display text-[11px] tracking-[0.06em] text-chrome">
        {base}
        {/* an xStock price is the token's (NVDAx), not the stock's: keep its lowercase x */}
        {q?.source === "xstock" && <span className="normal-case">x</span>}
      </span>
      <Flash value={price}>
        <Num value={price} format="price" className="text-[13.5px] text-fg" />
      </Flash>
      <ChangePct value={q?.change24hPct ?? null} className="text-[11.5px]" />
    </>
  );
  const cls = "flex h-11 shrink-0 items-center gap-2 border-r border-line px-3.5 last:border-r-0 hover:bg-white/[0.03]";
  if (battleSlug) {
    return (
      <Link href={`/b/${battleSlug}`} tabIndex={hidden ? -1 : undefined} onClick={() => play("whoosh")} className={cls} aria-label={`${base} battle`}>
        {body}
      </Link>
    );
  }
  if (asset && isBattleAsset(asset)) {
    return (
      <button type="button" tabIndex={hidden ? -1 : undefined} onClick={() => openWith({ asset })} className={cls} aria-label={`Start a ${base} battle`}>
        {body}
      </button>
    );
  }
  return (
    <Link href={liveHref(tagForSymbol(symbol) ?? base)} tabIndex={hidden ? -1 : undefined} onClick={() => play("whoosh")} className={cls} aria-label={`${base} in the LIVE feed`}>
      {body}
    </Link>
  );
}

/** A Kalshi market under the stream: hook, live YES/NO. Tap opens the Kalshi sheet. */
function MarketRow({ market: stored, active, wide, className }: { market: VideoMarket; active: boolean; wide: boolean; className?: string }) {
  const { market } = useMarket(active ? stored.ticker : null);
  const yes = market?.yes_price ?? stored.yes_price;
  const no = market?.no_price ?? stored.no_price;
  const hook = market?.hook ?? stored.hook;
  return (
    <button
      type="button"
      onClick={() => {
        play("chip");
        openKalshiSheet({
          ticker: stored.ticker,
          side: "yes",
          preview: { title: stored.title, hook, yes_price: yes, no_price: no, kalshi_url: stored.kalshi_url, close_time: stored.close_time, volume_24h: stored.volume_24h },
        });
      }}
      className={cn("glass flex items-center gap-3 rounded-[14px] px-3 py-2.5 text-left transition-colors hover:bg-white/[0.04]", className)}
      aria-label={`Kalshi: ${stored.title}`}
    >
      <span className="min-w-0 flex-1">
        <span className={cn("type-display block truncate leading-tight text-fg", wide ? "text-[14px]" : "text-[13px]")}>{hook}</span>
        <span className="mt-0.5 block truncate text-[11px] text-mute">{stored.title}</span>
      </span>
      <span className="flex shrink-0 items-baseline gap-1">
        <span className="type-label text-[9px] text-ride/80">YES</span>
        <span className="num text-[18px] leading-none text-ride">
          <Num value={yes} format="int" />¢
        </span>
      </span>
      <span className="flex shrink-0 items-baseline gap-1">
        <span className="num text-[18px] leading-none text-fade">
          <Num value={no} format="int" />¢
        </span>
        <span className="type-label text-[9px] text-fade/80">NO</span>
      </span>
    </button>
  );
}
