"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { canonicalSymbol, MAX_QUOTE_SYMBOLS, type PythQuote, type QuoteRange } from "./types";

/**
 * Live quotes for any Pyth symbols, shared across every component on the page: one poll of
 * GET /api/quotes (~5s) for all subscribed symbols, paused while the tab is hidden.
 *
 *   const q = usePythQuotes(["Crypto.BTC/USD", "Equity.US.NVDA/USD", "TSLA"]);
 *   q["Equity.US.NVDA/USD"]?.price // number | null (null = no real price right now)
 *
 * Keys are the strings you passed in. A symbol is missing from the result until its first
 * quote arrives; invalid symbols never appear.
 */

const POLL_MS = 5_000;
const RETRY_MS = 15_000;

type Snapshot = ReadonlyMap<string, PythQuote>;

let snap: Snapshot = new Map();
const refs = new Map<string, number>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let busy = false;
/** New symbols arrived mid-poll: fetch again right after. */
let soon = false;
let visHooked = false;
const EMPTY: Snapshot = new Map();

const same = (a: PythQuote, b: PythQuote) =>
  a.price === b.price && a.at === b.at && a.market === b.market && a.change24hPct === b.change24hPct && a.source === b.source;

function schedule(ms: number) {
  if (timer) clearTimeout(timer);
  timer = refs.size ? setTimeout(poll, ms) : null;
}

async function poll() {
  timer = null;
  const symbols = [...refs.keys()].sort();
  if (!symbols.length) return;
  if (busy) return;
  if (document.visibilityState === "hidden") return schedule(POLL_MS);
  busy = true;
  soon = false;
  let ok = true;
  try {
    const next = new Map(snap);
    let changed = false;
    for (let i = 0; i < symbols.length; i += MAX_QUOTE_SYMBOLS) {
      const chunk = symbols.slice(i, i + MAX_QUOTE_SYMBOLS);
      const res = await fetch(`/api/quotes?symbols=${encodeURIComponent(chunk.join(","))}`, { cache: "no-store" });
      if (!res.ok) {
        ok = false;
        continue;
      }
      const json = (await res.json()) as { quotes?: PythQuote[] };
      for (const q of json.quotes ?? []) {
        const prev = next.get(q.symbol);
        if (prev && same(prev, q)) continue;
        next.set(q.symbol, q);
        changed = true;
      }
    }
    if (changed) {
      snap = next;
      listeners.forEach((l) => l());
    }
  } catch {
    ok = false; // network blip: keep the last quotes
  } finally {
    busy = false;
  }
  schedule(soon ? 30 : ok ? POLL_MS : RETRY_MS);
}

function onVisibility() {
  if (document.visibilityState === "visible") schedule(0);
}

function retain(symbols: string[]): () => void {
  let added = false;
  for (const s of symbols) {
    const n = refs.get(s) ?? 0;
    refs.set(s, n + 1);
    if (n === 0 && !snap.has(s)) added = true;
  }
  if (!visHooked) {
    document.addEventListener("visibilitychange", onVisibility);
    visHooked = true;
  }
  // New symbols: fetch now (coalesced across components mounting together).
  if (added) {
    soon = true;
    if (!busy) schedule(30);
  } else if (!timer && !busy) schedule(POLL_MS);
  return () => {
    for (const s of symbols) {
      const n = (refs.get(s) ?? 1) - 1;
      if (n <= 0) refs.delete(s);
      else refs.set(s, n);
    }
    if (!refs.size) {
      if (timer) clearTimeout(timer);
      timer = null;
      document.removeEventListener("visibilitychange", onVisibility);
      visHooked = false;
    }
  };
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

const getSnap = () => snap;
const getServerSnap = () => EMPTY;

/** Latest cached quote for a symbol (no subscription). */
export function peekQuote(symbol: string): PythQuote | undefined {
  const c = canonicalSymbol(symbol);
  return c ? snap.get(c) : undefined;
}

export function usePythQuotes(symbols: readonly string[]): Record<string, PythQuote> {
  const key = symbols.join("\n");
  const pairs = useMemo(
    () =>
      key
        ? key.split("\n").map((raw) => [raw, canonicalSymbol(raw)] as const)
        : [],
    [key],
  );
  const canonKey = useMemo(() => [...new Set(pairs.map(([, c]) => c).filter((c): c is string => !!c))].join("\n"), [pairs]);
  useEffect(() => (canonKey ? retain(canonKey.split("\n")) : undefined), [canonKey]);
  const all = useSyncExternalStore(subscribe, getSnap, getServerSnap);
  return useMemo(() => {
    const out: Record<string, PythQuote> = {};
    for (const [raw, c] of pairs) {
      const q = c ? all.get(c) : undefined;
      if (q) out[raw] = q;
    }
    return out;
  }, [all, pairs]);
}

// ---------------------------------------------------------------------------
// History (GET /api/quotes/history): real Pyth samples, cached per symbol + range
// ---------------------------------------------------------------------------

export type QuotePoint = [t: number, price: number];

const histories = new Map<string, { points: QuotePoint[]; at: number }>();
const histInflight = new Map<string, Promise<void>>();
const histListeners = new Set<() => void>();
let histVersion = 0;
const HIST_TTL_MS = 60_000;

function loadHistory(symbol: string, range: QuoteRange) {
  const k = `${symbol}|${range}`;
  const hit = histories.get(k);
  if ((hit && Date.now() - hit.at < HIST_TTL_MS) || histInflight.has(k)) return;
  const p = fetch(`/api/quotes/history?symbol=${encodeURIComponent(symbol)}&range=${range}`, { cache: "no-store" })
    .then(async (res) => {
      if (!res.ok) return;
      const json = (await res.json()) as { points?: unknown };
      const pts = Array.isArray(json.points)
        ? json.points.filter(
            (p): p is QuotePoint => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[1] > 0,
          )
        : [];
      histories.set(k, { points: pts, at: Date.now() });
      histVersion++;
      histListeners.forEach((l) => l());
    })
    .catch(() => {})
    .finally(() => histInflight.delete(k));
  histInflight.set(k, p);
}

function subscribeHist(l: () => void) {
  histListeners.add(l);
  return () => {
    histListeners.delete(l);
  };
}

/** Pyth price history for one symbol over `range` (oldest first); null until loaded. */
export function useQuoteHistory(symbol: string | null | undefined, range: QuoteRange): QuotePoint[] | null {
  const c = symbol ? canonicalSymbol(symbol) : null;
  useEffect(() => {
    if (c) loadHistory(c, range);
  }, [c, range]);
  const v = useSyncExternalStore(subscribeHist, () => histVersion, () => -1);
  return useMemo(() => (c && v >= 0 ? (histories.get(`${c}|${range}`)?.points ?? null) : null), [c, range, v]);
}
