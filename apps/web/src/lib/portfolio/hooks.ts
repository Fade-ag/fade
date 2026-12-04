"use client";

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { getFreshIdentityToken } from "@/lib/auth/token";
import { usePythQuotes } from "@/lib/quotes/usePythQuotes";
import { useFadeWallet } from "@/lib/wallet/context";
import { fadeCountsInNetWorth, totalsOf } from "./math";
import type { BagItem, Holding, PortfolioResponse, PortfolioTotals, Range, ValuePoint } from "./types";

/**
 * Client side of the portfolio: one shared store per page (the PORTFOLIO tab and the news
 * reel's ticking bar read the same fetch), live re-pricing from the shared Pyth quotes, and
 * this session's net-worth ticks for the chart. Nothing here is ever made up: no data = null.
 */

const REFRESH_MS = 60_000;
const COUNT_FADE = fadeCountsInNetWorth(process.env.NEXT_PUBLIC_SOLANA_CLUSTER);

export type LoadStatus = "idle" | "loading" | "ready" | "error";

interface Store {
  /** Whose data this is (wallet address); a new key drops the old data. */
  key: string | null;
  data: PortfolioResponse | null;
  status: LoadStatus;
  error: string | null;
}

let store: Store = { key: null, data: null, status: "idle", error: null };
const listeners = new Set<() => void>();
const holders = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
let inflight: Promise<void> | null = null;

function set(patch: Partial<Store>) {
  store = { ...store, ...patch };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

async function authed(path: string, init: RequestInit = {}): Promise<Response | null> {
  const token = await getFreshIdentityToken();
  if (!token) return null;
  return fetch(path, {
    ...init,
    cache: "no-store",
    headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}` },
  });
}

async function errorOf(res: Response): Promise<string> {
  const j = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return typeof j?.error === "string" ? j.error : `http ${res.status}`;
}

function schedule() {
  if (timer) clearTimeout(timer);
  timer = null;
  const key = [...holders.keys()][0];
  if (!key) return;
  timer = setTimeout(() => {
    if (document.visibilityState === "visible") void load(key);
    else schedule();
  }, REFRESH_MS);
}

function load(key: string, opts: { fresh?: boolean } = {}): Promise<void> {
  if (inflight) return inflight;
  if (store.key !== key) set({ key, data: null, status: "loading", error: null });
  else if (!store.data) set({ status: "loading" });
  inflight = (async () => {
    try {
      const res = await authed(`/api/portfolio${opts.fresh ? "?fresh=1" : ""}`);
      if (store.key !== key) return;
      if (!res) return set({ status: "idle" });
      if (!res.ok) return set({ status: "error", error: await errorOf(res) });
      set({ data: (await res.json()) as PortfolioResponse, status: "ready", error: null });
    } catch {
      if (store.key === key) set({ status: "error", error: "network" });
    }
  })().finally(() => {
    inflight = null;
    schedule();
  });
  return inflight;
}

function onVisible() {
  const key = [...holders.keys()][0];
  if (document.visibilityState === "visible" && key && store.data && Date.now() - store.data.asOf > REFRESH_MS) void load(key);
}

function hold(key: string) {
  const n = holders.get(key) ?? 0;
  holders.set(key, n + 1);
  if (holders.size === 1 && n === 0) document.addEventListener("visibilitychange", onVisible);
  if (store.key !== key || (!store.data && !inflight) || (store.data && Date.now() - store.data.asOf > REFRESH_MS)) void load(key);
  else if (!timer) schedule();
  return () => {
    const m = (holders.get(key) ?? 1) - 1;
    if (m > 0) holders.set(key, m);
    else holders.delete(key);
    if (!holders.size) {
      if (timer) clearTimeout(timer);
      timer = null;
      document.removeEventListener("visibilitychange", onVisible);
    }
  };
}

const getStore = () => store;
const SIGNED_OUT: Store = { key: null, data: null, status: "idle", error: null };
const getServerStore = () => SIGNED_OUT;

export interface PortfolioState extends Store {
  /** Privy is configured and has finished loading. */
  ready: boolean;
  signedIn: boolean;
  /** Re-fetch now; `fresh` skips the server's brokerage cache (after linking). */
  refresh: (opts?: { fresh?: boolean }) => Promise<void>;
}

/** The signed-in user's portfolio (fetched once per minute while something reads it). */
export function usePortfolio(): PortfolioState {
  const w = useFadeWallet();
  const signedIn = w.enabled && w.ready && w.authenticated;
  const key = signedIn ? (w.address ?? "me") : null;
  useEffect(() => (key ? hold(key) : undefined), [key]);
  const s = useSyncExternalStore(subscribe, getStore, getServerStore);
  const refresh = useCallback(async (opts?: { fresh?: boolean }) => {
    if (key) await load(key, opts);
  }, [key]);
  const mine = key != null && s.key === key;
  return {
    ...(mine ? s : SIGNED_OUT),
    ready: w.ready,
    signedIn,
    refresh,
  };
}

// ---------------------------------------------------------------------------
// Live re-pricing
// ---------------------------------------------------------------------------

export interface LivePortfolio {
  holdings: Holding[];
  totals: PortfolioTotals;
}

/** Guard: a quote this far from the one the server priced with is a glitch, not a move. */
const MAX_DRIFT = 0.5;

/** Holdings re-priced by the shared Pyth quotes (ratio to the quote the server priced with). */
export function useLivePortfolio(data: PortfolioResponse | null): LivePortfolio | null {
  const symbols = useMemo(
    () => [...new Set((data?.holdings ?? []).map((h) => h.live?.symbol).filter((s): s is string => !!s))],
    [data],
  );
  const quotes = usePythQuotes(symbols);
  return useMemo(() => {
    if (!data) return null;
    const holdings = data.holdings.map((h) => {
      const q = h.live ? quotes[h.live.symbol] : undefined;
      if (!h.live || h.value == null || q?.price == null || !(h.live.px > 0)) return h;
      const r = q.price / h.live.px;
      if (!Number.isFinite(r) || r <= 0 || Math.abs(r - 1) > MAX_DRIFT) return h;
      return {
        ...h,
        value: h.value * r,
        price: h.price != null ? h.price * r : null,
        change24hPct: h.change24hPct != null ? ((1 + h.change24hPct / 100) * r - 1) * 100 : null,
      };
    });
    return { holdings, totals: totalsOf(holdings, { countFade: COUNT_FADE }) };
  }, [data, quotes]);
}

/** Do any counted holdings exist (wallet / brokerage, or FADE once it's mainnet)? */
export function holdsAnything(holdings: Holding[]): boolean {
  return holdings.some((h) => (h.source === "wallet" || h.source === "brokerage" || (COUNT_FADE && h.source === "fade")) && (h.value ?? 0) !== 0);
}

export interface PortfolioSummary {
  /** Net worth, USD, live. */
  value: number;
  /** USD change over 24h on the current holdings. */
  dayChange: number;
  dayChangePct: number;
}

/**
 * Net worth for any screen (the news reel's ticking bar): `{ value, dayChange, dayChangePct }`,
 * live. null while signed out, loading, or holding nothing; never a placeholder.
 */
export function usePortfolioSummary(): PortfolioSummary | null {
  const p = usePortfolio();
  const live = useLivePortfolio(p.data);
  return useMemo(() => {
    if (!p.signedIn || !live || !holdsAnything(live.holdings) || !(live.totals.value > 0)) return null;
    return { value: live.totals.value, dayChange: live.totals.change24h, dayChangePct: live.totals.change24hPct ?? 0 };
  }, [p.signedIn, live]);
}

// ---------------------------------------------------------------------------
// Session ticks: the live net worth as it moves (kept for this tab in sessionStorage)
// ---------------------------------------------------------------------------

const TICK_MIN_GAP_S = 2;
const MAX_TICKS = 2_000;
const ticks = new Map<string, ValuePoint[]>();
const tickListeners = new Set<() => void>();
const NO_TICKS: ValuePoint[] = [];

function tickKey(key: string) {
  return `fade:pf:ticks:${key}`;
}

function readTicks(key: string): ValuePoint[] {
  let list = ticks.get(key);
  if (list) return list;
  list = [];
  try {
    const raw = window.sessionStorage.getItem(tickKey(key));
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (Array.isArray(parsed)) {
      list = parsed.filter(
        (p): p is ValuePoint => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]),
      );
    }
  } catch {
    list = [];
  }
  ticks.set(key, list);
  return list;
}

/** Appends a live net-worth tick (throttled; ignored when nothing moved). */
export function recordTick(key: string, value: number) {
  if (!Number.isFinite(value)) return;
  const prev = readTicks(key);
  const t = Math.floor(Date.now() / 1000);
  const last = prev[prev.length - 1];
  if (last && (t - last[0] < TICK_MIN_GAP_S || Math.abs(last[1] - value) < 0.005)) return;
  const next: ValuePoint[] = [...prev.slice(-(MAX_TICKS - 1)), [t, Math.round(value * 100) / 100]];
  ticks.set(key, next);
  try {
    window.sessionStorage.setItem(tickKey(key), JSON.stringify(next));
  } catch {
    // storage full or blocked: keep them in memory
  }
  tickListeners.forEach((l) => l());
}

function subscribeTicks(l: () => void) {
  tickListeners.add(l);
  return () => {
    tickListeners.delete(l);
  };
}

export function useSessionTicks(key: string | null): ValuePoint[] {
  return useSyncExternalStore(
    subscribeTicks,
    () => (key ? readTicks(key) : NO_TICKS),
    () => NO_TICKS,
  );
}

// ---------------------------------------------------------------------------
// Snapshot history (GET /api/portfolio/history)
// ---------------------------------------------------------------------------

const HISTORY_TTL_MS = 60_000;
const histories = new Map<string, { points: ValuePoint[]; at: number }>();
const histInflight = new Set<string>();
const histListeners = new Set<() => void>();
let histVersion = 0;

function loadHistory(key: string, range: Range) {
  const k = `${key}|${range}`;
  const hit = histories.get(k);
  if ((hit && Date.now() - hit.at < HISTORY_TTL_MS) || histInflight.has(k)) return;
  histInflight.add(k);
  void authed(`/api/portfolio/history?range=${range}`)
    .then(async (res) => {
      if (!res?.ok) return;
      const j = (await res.json()) as { points?: ValuePoint[] };
      histories.set(k, { points: Array.isArray(j.points) ? j.points : [], at: Date.now() });
      histVersion++;
      histListeners.forEach((l) => l());
    })
    .catch(() => {})
    .finally(() => histInflight.delete(k));
}

function subscribeHist(l: () => void) {
  histListeners.add(l);
  return () => {
    histListeners.delete(l);
  };
}

/** Saved net-worth snapshots for the range (null until loaded). Reloads when a new snapshot lands. */
export function usePortfolioHistory(key: string | null, range: Range, snapshotAt: number | null): ValuePoint[] | null {
  useEffect(() => {
    if (!key) return;
    if (snapshotAt) histories.delete(`${key}|${range}`);
    loadHistory(key, range);
  }, [key, range, snapshotAt]);
  const v = useSyncExternalStore(subscribeHist, () => histVersion, () => -1);
  return useMemo(() => (key && v >= 0 ? (histories.get(`${key}|${range}`)?.points ?? null) : null), [key, range, v]);
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export class ActionError extends Error {}

async function call(path: string, init: RequestInit): Promise<unknown> {
  const res = await authed(path, init);
  if (!res) throw new ActionError("SIGN IN FIRST");
  if (!res.ok) throw new ActionError((await errorOf(res)).toUpperCase());
  return res.json();
}

function patchWatchlist(w: { tickers?: unknown; isDefault?: unknown }) {
  if (!store.data || !Array.isArray(w.tickers)) return;
  set({ data: { ...store.data, watchlist: { tickers: w.tickers.map(String), isDefault: w.isDefault === true } } });
}

export async function addToWatchlist(ticker: string) {
  patchWatchlist(
    (await call("/api/watchlist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticker }),
    })) as { tickers?: unknown },
  );
}

export async function removeFromWatchlist(ticker: string) {
  patchWatchlist((await call(`/api/watchlist?ticker=${encodeURIComponent(ticker)}`, { method: "DELETE" })) as { tickers?: unknown });
}

/** Opens SnapTrade's read-only Connection Portal in this tab. */
export async function connectBrokerage() {
  const j = (await call("/api/brokerage/connect", { method: "POST" })) as { url?: unknown };
  if (typeof j.url !== "string" || !j.url.startsWith("https://")) throw new ActionError("BROKERAGE UNAVAILABLE");
  window.location.assign(j.url);
}

export async function disconnectBrokerage() {
  await call("/api/brokerage", { method: "DELETE" });
  const key = store.key;
  if (key) await load(key, { fresh: true });
}

// ---------------------------------------------------------------------------
// LIVE ACTION FOR YOUR BAGS (GET /api/portfolio/bags, public)
// ---------------------------------------------------------------------------

const BAGS_TTL_MS = 30_000;
const bags = new Map<string, { items: BagItem[]; at: number }>();
const bagsInflight = new Set<string>();
const bagListeners = new Set<() => void>();
let bagsVersion = 0;

function loadBags(tagKey: string) {
  const hit = bags.get(tagKey);
  if ((hit && Date.now() - hit.at < BAGS_TTL_MS) || bagsInflight.has(tagKey)) return;
  bagsInflight.add(tagKey);
  fetch(`/api/portfolio/bags?tags=${encodeURIComponent(tagKey)}`, { cache: "no-store" })
    .then(async (res) => {
      if (!res.ok) return;
      const j = (await res.json()) as { items?: BagItem[] };
      bags.set(tagKey, { items: Array.isArray(j.items) ? j.items : [], at: Date.now() });
      bagsVersion++;
      bagListeners.forEach((l) => l());
    })
    .catch(() => {})
    .finally(() => bagsInflight.delete(tagKey));
}

function subscribeBags(l: () => void) {
  bagListeners.add(l);
  return () => {
    bagListeners.delete(l);
  };
}

/** Live battles + Kalshi reels for these tags (null until loaded; refreshed every 30s). */
export function useBags(tags: readonly string[]): BagItem[] | null {
  const tagKey = tags.join(",");
  useEffect(() => {
    if (!tagKey) return;
    loadBags(tagKey);
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") loadBags(tagKey);
    }, BAGS_TTL_MS);
    return () => window.clearInterval(id);
  }, [tagKey]);
  const v = useSyncExternalStore(subscribeBags, () => bagsVersion, () => -1);
  return useMemo(() => (tagKey && v >= 0 ? (bags.get(tagKey)?.items ?? null) : null), [tagKey, v]);
}
