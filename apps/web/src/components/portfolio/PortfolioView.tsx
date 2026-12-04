"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { EchoButton } from "@/components/ui/EchoButton";
import { Num } from "@/components/ui/Num";
import { cn } from "@/lib/cn";
import { fx } from "@/lib/fx";
import { play } from "@/lib/hooks/sound";
import { useNow } from "@/lib/hooks/useNow";
import { toast } from "@/lib/hooks/useToast";
import {
  holdsAnything,
  recordTick,
  useLivePortfolio,
  usePortfolio,
  usePortfolioHistory,
  useSessionTicks,
} from "@/lib/portfolio/hooks";
import { collectTags } from "@/lib/portfolio/tags";
import { DEFAULT_WATCHLIST, type Holding, type Range } from "@/lib/portfolio/types";
import { symbolForTicker } from "@/lib/quotes/types";
import { usePythQuotes, useQuoteHistory } from "@/lib/quotes/usePythQuotes";
import { useFadeWallet } from "@/lib/wallet/context";
import { BagsCarousel } from "./Bags";
import type { Pt } from "./chart-engine";
import { Hero } from "./Hero";
import { BetRow, ChangePct, HoldingRow, MarketTag, SectionHead } from "./Rows";
import { BrokerageSection, WatchlistSection } from "./Stocks";

/** Real points from several sources (snapshots, session ticks, now), one per second, sorted. */
function merge(...lists: (readonly Pt[] | null | undefined)[]): Pt[] {
  const m = new Map<number, number>();
  for (const l of lists) {
    if (!l) continue;
    for (const [t, v] of l) if (Number.isFinite(t) && Number.isFinite(v)) m.set(Math.round(t), v);
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]);
}

const sum = (hs: Holding[]) => hs.reduce((s, h) => s + (h.value ?? 0), 0);

export function PortfolioView() {
  const w = useFadeWallet();
  const p = usePortfolio();
  const live = useLivePortfolio(p.data);
  const [range, setRange] = useState<Range>("24h");
  const [openRow, setOpenRow] = useState<string | null>(null);
  const toggle = (id: string) => setOpenRow((cur) => (cur === id ? null : id));

  const watchTickers = useMemo(
    () => (p.signedIn && p.data?.watchlist.tickers.length ? p.data.watchlist.tickers : [...DEFAULT_WATCHLIST]),
    [p.signedIn, p.data],
  );
  const quotes = usePythQuotes(useMemo(() => watchTickers.map(symbolForTicker), [watchTickers]));

  const pending = (w.enabled && !w.ready) || (p.signedIn && !p.data && p.status !== "error");
  const holding = !!live && holdsAnything(live.holdings);

  // Back from SnapTrade's portal (?brokerage=linked): skip the server's 60s brokerage cache once, celebrate.
  const linkedDone = useRef(false);
  const { signedIn, refresh } = p;
  useEffect(() => {
    if (!signedIn || linkedDone.current) return;
    if (new URLSearchParams(window.location.search).get("brokerage") !== "linked") return;
    linkedDone.current = true;
    const url = new URL(window.location.href);
    url.searchParams.delete("brokerage");
    window.history.replaceState(null, "", url);
    void refresh({ fresh: true }).then(() => {
      toast("BROKERAGE LINKED", "gold");
      play("win");
      fx.sparks({ x: window.innerWidth / 2, y: window.innerHeight * 0.3, tone: "gold", power: 2 });
    });
  }, [signedIn, refresh]);

  const wallet = live?.holdings.filter((h) => h.source === "wallet") ?? [];
  const bets = live?.holdings.filter((h) => h.source === "fade") ?? [];
  const brokerage = live?.holdings.filter((h) => h.source === "brokerage") ?? [];
  const liveBets = bets.filter((h) => h.bet?.status === "open").length;

  const bagTags = useMemo(() => {
    const own = live ? collectTags(live.holdings.filter((h) => h.source !== "fade" || h.bet?.status === "open")) : [];
    return [...new Set([...own, ...watchTickers])].slice(0, 12);
  }, [live, watchTickers]);

  const showNet = !pending && holding && !!live;

  return (
    <div className="mx-auto w-full max-w-[1080px] px-5 pt-4 pb-12 md:px-10 md:pt-8">
      {showNet ? (
        <NetHero
          storeKey={p.key}
          value={live!.totals.value}
          change={live!.totals.change24h}
          changePct={live!.totals.change24hPct}
          snapshotAt={p.data?.snapshot ? p.data.asOf : null}
          range={range}
          onRange={setRange}
          wallets={p.data?.wallets.length ?? 0}
        />
      ) : pending ? (
        <Hero
          label={<span className="type-label">NET WORTH</span>}
          value={null}
          format="usdCents"
          change={null}
          changePct={null}
          changeLabel=""
          points={[]}
          range={range}
          onRange={setRange}
          unit="usd"
        />
      ) : (
        <WatchHero tickers={watchTickers} range={range} onRange={setRange} />
      )}

      {p.status === "error" && !p.data && (
        <button
          type="button"
          onClick={() => void refresh()}
          className="type-label mt-4 h-8 rounded-full px-3 text-[10px] text-fade ring-1 ring-fade/40"
        >
          PORTFOLIO OFFLINE · RETRY
        </button>
      )}

      <div className="mt-8 grid gap-8 md:mt-10 md:grid-cols-[1.15fr_1fr] md:gap-x-12">
        <div className="flex min-w-0 flex-col gap-8">
          {wallet.length > 0 && (
            <section aria-label="Wallet">
              <SectionHead
                label="WALLET · MAINNET"
                right={<Num value={sum(wallet)} format="usdCents" className="text-[12px] text-fg/80" />}
              />
              <ul className="mt-1">
                {wallet.map((h) => (
                  <HoldingRow key={h.id} h={h} open={openRow === h.id} onToggle={h.tags.length ? () => toggle(h.id) : undefined}>
                    <BagsCarousel tags={h.tags} title={null} compact />
                  </HoldingRow>
                ))}
              </ul>
            </section>
          )}
          {p.signedIn && p.data?.status.wallet === "error" && (
            <p className="type-label text-[10px] text-fade">WALLET DATA OFFLINE</p>
          )}

          {bets.length > 0 && (
            <section aria-label="FADE bets">
              <SectionHead
                label={p.data && bets[0]?.network === "mainnet" ? "FADE · MAINNET" : "FADE · DEVNET"}
                right={
                  liveBets > 0 ? (
                    <span className="flex items-center gap-1.5">
                      <span className="size-1.5 animate-pulse rounded-full bg-fade" />
                      <span className="num text-[11px] text-fg/80">{liveBets} LIVE</span>
                    </span>
                  ) : null
                }
              />
              <ul className="mt-1">
                {bets.map((h) => (
                  <BetRow key={h.id} h={h} />
                ))}
              </ul>
            </section>
          )}

          {p.signedIn && p.data && (
            <BrokerageSection state={p.data.status.brokerage} holdings={brokerage} openRow={openRow} onToggle={toggle} />
          )}

          {!pending && !p.signedIn && (
            <>
              <BagsCarousel tags={bagTags} />
              {w.enabled && <ConnectCard onLogin={w.login} />}
            </>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-8">
          {(pending || p.signedIn) && <BagsCarousel tags={bagTags} />}
          <WatchlistSection
            tickers={watchTickers}
            quotes={quotes}
            signedIn={p.signedIn}
            onLogin={w.login}
            openRow={openRow}
            onToggle={toggle}
          />
        </div>
      </div>
    </div>
  );
}

function NetHero({
  storeKey,
  value,
  change,
  changePct,
  snapshotAt,
  range,
  onRange,
  wallets,
}: {
  storeKey: string | null;
  value: number;
  change: number;
  changePct: number | null;
  snapshotAt: number | null;
  range: Range;
  onRange: (r: Range) => void;
  wallets: number;
}) {
  const now = useNow();
  const history = usePortfolioHistory(storeKey, range, snapshotAt);
  const ticks = useSessionTicks(storeKey);
  useEffect(() => {
    if (storeKey) recordTick(storeKey, value);
  }, [storeKey, value]);
  const points = useMemo(
    () => merge(history, ticks, now > 0 ? [[now / 1000, value]] : null),
    [history, ticks, now, value],
  );
  return (
    <Hero
      label={
        <>
          <span className="type-label">NET WORTH</span>
          {wallets > 1 && <span className="type-label text-[9.5px] text-dim">· {wallets} WALLETS</span>}
        </>
      }
      value={value}
      format="usdCents"
      change={change}
      changePct={changePct}
      changeLabel="24H · CURRENT BAGS"
      points={points}
      range={range}
      onRange={onRange}
      unit="usd"
    />
  );
}

/** Signed out or holding nothing: a watched ticker, live, with real Pyth history. */
function WatchHero({ tickers, range, onRange }: { tickers: string[]; range: Range; onRange: (r: Range) => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const ticker = picked && tickers.includes(picked) ? picked : tickers[0]!;
  const symbol = symbolForTicker(ticker);
  const symbols = useMemo(() => tickers.map(symbolForTicker), [tickers]);
  const quotes = usePythQuotes(symbols);
  const q = quotes[symbol];
  const history = useQuoteHistory(symbol, range);
  const tickKey = `q:${symbol}`;
  const ticks = useSessionTicks(tickKey);
  const now = useNow();
  const price = q?.price ?? null;
  useEffect(() => {
    if (price != null) recordTick(tickKey, price);
  }, [tickKey, price]);
  const points = useMemo(
    () => merge(history, ticks, now > 0 && price != null ? [[now / 1000, price]] : null),
    [history, ticks, now, price],
  );
  const pctChange = q?.change24hPct ?? null;
  const change = q?.price != null && pctChange != null ? q.price - q.price / (1 + pctChange / 100) : null;

  return (
    <Hero
      label={
        <>
          <span className="type-label text-fg">{ticker}</span>
          {q?.name && q.name !== ticker && <span className="type-label truncate text-[10px]">{q.name}</span>}
          <MarketTag market={q?.market ?? null} />
        </>
      }
      value={q?.price ?? null}
      format="price"
      change={change}
      changePct={pctChange}
      changeLabel="24H"
      points={points}
      range={range}
      onRange={onRange}
      unit="price"
      footer={
        <div className="-mx-5 flex w-[calc(100%+2.5rem)] gap-2 overflow-x-auto px-5 [scrollbar-width:none] md:mx-0 md:w-auto md:px-0 [&::-webkit-scrollbar]:hidden">
          {tickers.map((t) => {
            const tq = quotes[symbolForTicker(t)];
            const on = t === ticker;
            return (
              <button
                key={t}
                type="button"
                onClick={() => {
                  if (on) return;
                  play("click");
                  setPicked(t);
                }}
                aria-pressed={on}
                className={cn(
                  "flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 ring-1 transition-colors",
                  on ? "bg-white/[0.09] ring-line-2" : "ring-line hover:bg-white/[0.04]",
                )}
              >
                <span className={cn("type-label text-[10px]", on ? "text-fg" : "text-fg/70")}>{t}</span>
                <ChangePct value={tq?.change24hPct ?? null} className="text-[10.5px]" />
              </button>
            );
          })}
        </div>
      }
    />
  );
}

function ConnectCard({ onLogin }: { onLogin: () => void }) {
  return (
    <section className="glass relative overflow-hidden rounded-[20px] p-5" aria-label="Sign in">
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-20 -left-10 size-56 rounded-full bg-[radial-gradient(circle,rgb(255_46_91/0.14),transparent_65%)]"
      />
      <span className="type-label">YOUR BAGS · LIVE</span>
      <p className="type-display mt-2 text-[28px] leading-[0.92] text-fg">
        WALLET.
        <br />
        STOCKS.
        <br />
        <span className="text-ride">BETS.</span>
      </p>
      <EchoButton tone="ride" size="md" className="mt-5 w-full" onClick={onLogin} echoLabel="SIGN IN">
        SIGN IN
      </EchoButton>
    </section>
  );
}
