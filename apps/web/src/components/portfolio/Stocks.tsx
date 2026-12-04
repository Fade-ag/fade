"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState, type FormEvent } from "react";
import { EchoButton } from "@/components/ui/EchoButton";
import { Num } from "@/components/ui/Num";
import { cn } from "@/lib/cn";
import { play } from "@/lib/hooks/sound";
import { toast } from "@/lib/hooks/useToast";
import {
  ActionError,
  addToWatchlist,
  connectBrokerage,
  disconnectBrokerage,
  removeFromWatchlist,
} from "@/lib/portfolio/hooks";
import { QUICK_ADD, TICKER_RE, WATCHLIST_MAX, type BrokerageState, type Holding } from "@/lib/portfolio/types";
import { symbolForTicker, type PythQuote } from "@/lib/quotes/types";
import { BagsCarousel } from "./Bags";
import { ChangePct, Flash, HoldingRow, MarketTag, SectionHead, TickerBadge } from "./Rows";

function fail(e: unknown) {
  play("rekt");
  toast(e instanceof ActionError ? e.message : "TRY AGAIN", "fade");
}

/** CONNECT BROKERAGE (SnapTrade, read-only) or the linked positions. */
export function BrokerageSection({
  state,
  holdings,
  openRow,
  onToggle,
  className,
}: {
  state: BrokerageState;
  holdings: Holding[];
  openRow: string | null;
  onToggle: (id: string) => void;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  if (state === "off") return null;
  const total = holdings.reduce((s, h) => s + (h.value ?? 0), 0);

  const connect = async () => {
    setBusy(true);
    try {
      await connectBrokerage();
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  };
  const disconnect = async () => {
    if (!confirm) {
      setConfirm(true);
      window.setTimeout(() => setConfirm(false), 3000);
      return;
    }
    setBusy(true);
    try {
      await disconnectBrokerage();
      toast("BROKERAGE DISCONNECTED");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  if (state === "linked") {
    return (
      <section className={className} aria-label="Stocks">
        <SectionHead
          label="STOCKS · BROKERAGE"
          right={
            <span className="flex items-center gap-3">
              <Num value={total} format="usdCents" className="text-[12px] text-fg/80" />
              <button
                type="button"
                disabled={busy}
                onClick={disconnect}
                className={cn("type-label h-7 rounded-full px-2.5 text-[9.5px] ring-1 transition-colors", confirm ? "text-fade ring-fade/50" : "ring-line hover:text-fg")}
              >
                {confirm ? "TAP TO CONFIRM" : "DISCONNECT"}
              </button>
            </span>
          }
        />
        {holdings.length ? (
          <ul className="mt-1">
            {holdings.map((h) => (
              <HoldingRow key={h.id} h={h} open={openRow === h.id} onToggle={h.tags.length ? () => onToggle(h.id) : undefined}>
                <BagsCarousel tags={h.tags} title={null} compact />
              </HoldingRow>
            ))}
          </ul>
        ) : (
          <p className="type-label mt-3 text-[10px]">SYNCING ACCOUNTS</p>
        )}
      </section>
    );
  }

  return (
    <section className={cn("glass relative overflow-hidden rounded-[20px] p-4", className)} aria-label="Connect brokerage">
      <div
        aria-hidden
        className="pointer-events-none absolute -top-16 -right-10 size-44 rounded-full bg-[radial-gradient(circle,rgb(184_255_44/0.16),transparent_65%)]"
      />
      <SectionHead label="STOCKS" right={<span className="type-label text-[9.5px]">READ-ONLY</span>} />
      {state === "error" && <p className="type-label mt-1 text-[10px] text-fade">BROKERAGE OFFLINE</p>}
      <EchoButton tone="chrome" size="md" className="mt-3 w-full" disabled={busy} onClick={connect} echoLabel="CONNECT BROKERAGE">
        {busy ? "OPENING…" : "CONNECT BROKERAGE"}
      </EchoButton>
      <p className="type-label mt-2.5 text-center text-[9.5px] text-dim">ROBINHOOD · SCHWAB · FIDELITY · IBKR</p>
    </section>
  );
}

/** Watchlist rows with live Pyth quotes; add/remove when signed in. */
export function WatchlistSection({
  tickers,
  quotes,
  signedIn,
  onLogin,
  openRow,
  onToggle,
  className,
}: {
  tickers: string[];
  quotes: Record<string, PythQuote>;
  signedIn: boolean;
  onLogin: () => void;
  openRow: string | null;
  onToggle: (id: string) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const full = tickers.length >= WATCHLIST_MAX;
  const chips = QUICK_ADD.filter((t) => !tickers.includes(t));

  const add = async (raw: string) => {
    const t = raw.trim().replace(/^\$/, "").toUpperCase();
    if (!signedIn) return onLogin();
    if (!TICKER_RE.test(t)) return fail(new ActionError("BAD TICKER"));
    setBusy(t);
    try {
      await addToWatchlist(t);
      play("chip");
      setDraft("");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };
  const remove = async (t: string) => {
    setBusy(t);
    try {
      await removeFromWatchlist(t);
      play("pop");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (draft.trim()) void add(draft);
  };

  return (
    <section className={className} aria-label="Watchlist">
      <SectionHead label="WATCHLIST" right={<span className="type-label text-[9.5px]">PYTH</span>} />
      <ul className="mt-1">
        <AnimatePresence initial={false}>
          {tickers.map((t) => {
            const q = quotes[symbolForTicker(t)];
            const id = `watch:${t}`;
            return (
              <motion.li
                key={t}
                layout="position"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ type: "spring", stiffness: 420, damping: 36 }}
                className="border-b border-line last:border-b-0"
              >
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      play("click");
                      onToggle(id);
                    }}
                    aria-expanded={openRow === id}
                    className="flex min-w-0 flex-1 items-center gap-3 py-3 text-left"
                  >
                    <TickerBadge symbol={t} tone={q?.change24hPct == null ? "chrome" : q.change24hPct < 0 ? "fade" : "ride"} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="text-[15px] font-semibold tracking-[-0.01em] text-fg">{t}</span>
                        <MarketTag market={q?.market ?? null} />
                      </span>
                      <span className="mt-1 block truncate text-[11.5px] text-mute">{q?.name && q.name !== t ? q.name : q?.kind === "crypto" ? "CRYPTO" : " "}</span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end">
                      {q?.price != null ? (
                        <Flash value={q.price}>
                          <Num value={q.price} format="price" className="text-[15px] font-semibold text-fg" />
                        </Flash>
                      ) : (
                        <span className="num text-[15px] text-dim">—</span>
                      )}
                      <ChangePct value={q?.change24hPct ?? null} className="mt-1" />
                    </span>
                  </button>
                  {signedIn && (
                    <button
                      type="button"
                      aria-label={`Remove ${t}`}
                      disabled={busy === t}
                      onClick={() => void remove(t)}
                      className="flex size-8 shrink-0 items-center justify-center rounded-full text-dim transition-colors hover:bg-white/[0.05] hover:text-fg"
                    >
                      <span aria-hidden className="text-[16px] leading-none">×</span>
                    </button>
                  )}
                </div>
                {openRow === id && <BagsCarousel tags={[t]} title={null} compact />}
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
      {!full && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {chips.map((t) => (
            <button
              key={t}
              type="button"
              disabled={busy === t}
              onClick={() => void add(t)}
              className="type-label h-8 rounded-full px-3 text-[10px] text-fg/80 ring-1 ring-line-2 transition-colors hover:bg-white/[0.05] hover:text-fg"
            >
              + {t}
            </button>
          ))}
          {signedIn && (
            <form onSubmit={submit} className="flex h-8 min-w-0 flex-1 items-center rounded-full pr-1 pl-3 ring-1 ring-line focus-within:ring-line-2">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value.toUpperCase().slice(0, 10))}
                placeholder="ADD TICKER"
                aria-label="Add ticker"
                autoCapitalize="characters"
                spellCheck={false}
                className="num min-w-0 flex-1 bg-transparent text-[12px] text-fg outline-none placeholder:font-sans placeholder:text-[10px] placeholder:font-semibold placeholder:tracking-[0.14em] placeholder:text-dim"
              />
              {draft && (
                <button type="submit" disabled={!!busy} className="type-label h-6 rounded-full bg-white/[0.08] px-2.5 text-[9.5px] text-fg">
                  ADD
                </button>
              )}
            </form>
          )}
        </div>
      )}
    </section>
  );
}
