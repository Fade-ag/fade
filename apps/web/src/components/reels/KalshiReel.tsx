"use client";

import Link from "next/link";
import { useCallback } from "react";
import { EchoButton } from "@/components/ui/EchoButton";
import { Num } from "@/components/ui/Num";
import { cn } from "@/lib/cn";
import { fx } from "@/lib/fx";
import { play } from "@/lib/hooks/sound";
import { liveHref } from "@/lib/reels/href";
import { openKalshiSheet, type KalshiSide } from "@/lib/reels/sheet";
import type { MarketReel } from "@/lib/reels/types";
import { useMarket } from "@/lib/reels/useMarket";
import { closeLabel, compactCount } from "./format";
import { OddsChart } from "./OddsChart";
import { ReelMedia } from "./ReelMedia";

/** Hook size by length: short hooks go huge, six-word hooks still fit three lines at 390px. */
function hookSize(hook: string) {
  if (hook.length <= 18) return "text-[clamp(34px,10.5vw,54px)]";
  if (hook.length <= 30) return "text-[clamp(29px,8.6vw,46px)]";
  return "text-[clamp(25px,7.2vw,40px)]";
}

/**
 * One Kalshi prediction-market reel, same frame as a battle reel: the market's YES-price
 * history glows behind it, the hook up top, live odds and the RIDE (YES) / FADE (NO) dock at
 * the thumb. Tapping a side opens the Kalshi sheet. `near` = active ±1 (mounts the chart).
 */
export function KalshiReel({ reel, active, near, wide }: { reel: MarketReel; active: boolean; near: boolean; wide: boolean }) {
  const { market } = useMarket(active ? reel.ticker : null);
  const yes = market?.yes_price ?? reel.yes_price;
  const no = market?.no_price ?? reel.no_price;
  const mid = Math.max(0, Math.min(100, (yes + (100 - no)) / 2));
  const closes = closeLabel(market?.close_time ?? reel.close_time);
  const vol = market?.volume_24h ?? reel.volume_24h;
  const hasMedia = !!(reel.embed_url || reel.video_url);
  const tags = reel.tags.filter((t) => t !== "SPORTS" && t !== "CRYPTO").slice(0, 3);

  const pick = useCallback(
    (side: KalshiSide, el: Element | null) => {
      play("chip");
      fx.sparksAt(el, { tone: side === "yes" ? "ride" : "fade", power: 1 });
      openKalshiSheet({
        ticker: reel.ticker,
        side,
        preview: { title: reel.title, hook: reel.hook, yes_price: yes, no_price: no, kalshi_url: reel.kalshi_url, close_time: reel.close_time, volume_24h: vol },
      });
    },
    [reel, yes, no, vol],
  );

  return (
    <article className="relative mx-auto flex h-full w-full max-w-[560px] flex-col overflow-hidden px-3 pt-[56px] pb-3 md:px-4">
      {/* background: the market's own price history under a dark scrim */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        {near && <OddsChart points={reel.chart} live={mid} active={active} className="absolute inset-0 h-full w-full" />}
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgb(7_8_10/0.94)_0%,rgb(7_8_10/0.62)_26%,rgb(7_8_10/0.16)_50%,rgb(7_8_10/0.5)_70%,rgb(7_8_10/0.97)_88%)]" />
        <div
          className={cn("absolute inset-x-0 bottom-0 h-1/2 transition-opacity duration-700", wide ? "opacity-60" : "opacity-100")}
          style={{
            background:
              mid >= 50
                ? "radial-gradient(90% 60% at 50% 100%, rgb(184 255 44 / 0.12), transparent 70%)"
                : "radial-gradient(90% 60% at 50% 100%, rgb(255 46 91 / 0.14), transparent 70%)",
          }}
        />
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div className="flex h-7 items-center gap-1.5">
          <span className="type-display inline-flex h-6 items-center rounded-full border border-line-2 bg-ink-1/70 px-2.5 text-[9.5px] tracking-[0.08em] text-chrome">
            KALSHI
          </span>
          {tags.map((t) => (
            <Link
              key={t}
              href={liveHref(t)}
              onClick={() => play("click")}
              className="num inline-flex h-6 items-center rounded-full px-2 text-[10.5px] font-semibold tracking-[0.04em] text-mute transition-colors hover:text-ride"
            >
              #{t}
            </Link>
          ))}
          {closes && <span className="num ml-auto shrink-0 text-[10.5px] tracking-[0.04em] text-dim">{closes}</span>}
        </div>

        <h2 className={cn("type-display mt-4 leading-[0.98] break-words text-balance text-fg", hookSize(reel.hook))}>{reel.hook}</h2>
        <p className="mt-3 line-clamp-2 max-w-[46ch] text-[13px] leading-snug text-mute">{reel.title}</p>

        {hasMedia && near ? (
          <ReelMedia embedUrl={reel.embed_url} videoUrl={reel.video_url} active={active} className="mt-4 aspect-video w-full overflow-hidden rounded-[16px]" />
        ) : null}
        <div className="min-h-0 flex-1" />
      </div>

      {/* thumb dock: live odds, then the two sides */}
      <div className="relative mt-3">
        <div className="flex items-end justify-between px-1">
          <div className="flex items-baseline gap-2">
            <span className="type-label text-ride/80">YES</span>
            <span className="num text-[34px] leading-none text-ride [text-shadow:0_0_24px_rgb(184_255_44/0.45)]">
              <Num value={yes} format="int" />¢
            </span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="num text-[34px] leading-none text-fade [text-shadow:0_0_24px_rgb(255_46_91/0.45)]">
              <Num value={no} format="int" />¢
            </span>
            <span className="type-label text-fade/80">NO</span>
          </div>
        </div>
        <div className="mt-2.5 flex h-1.5 overflow-hidden rounded-full bg-ink-2" aria-hidden>
          <div className="h-full bg-ride transition-[width] duration-700 ease-out" style={{ width: `${mid}%` }} />
          <div className="h-full flex-1 bg-fade" />
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2.5">
          <EchoButton tone="ride" size="lg" className="w-full px-2" onClick={(e) => pick("yes", e.currentTarget)} aria-label={`Ride: buy YES at ${yes} cents on Kalshi`}>
            RIDE (YES)
          </EchoButton>
          <EchoButton tone="fade" size="lg" className="w-full px-2" onClick={(e) => pick("no", e.currentTarget)} aria-label={`Fade: buy NO at ${no} cents on Kalshi`}>
            FADE (NO)
          </EchoButton>
        </div>
        <div className="mt-2 flex h-3.5 items-center justify-between px-1">
          <span className="num text-[9.5px] tracking-[0.08em] text-dim">{market?.priced === "last" ? "LAST TRADE · NO LIVE QUOTE ON KALSHI" : "ODDS FROM KALSHI"}</span>
          {vol > 0 && <span className="num text-[9.5px] tracking-[0.08em] text-dim">VOL 24H {compactCount(vol)}</span>}
        </div>
      </div>
    </article>
  );
}
