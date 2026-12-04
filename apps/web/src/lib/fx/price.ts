"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { Asset } from "@/lib/types";

/**
 * Price series for charts: history backfill from GET /api/live/history plus live ticks
 * from GET /api/price (~2s, one request for every subscribed asset). Only real points:
 * a missing route or an empty answer leaves the series short and retries quietly.
 */

/** [unix seconds, USD price] */
export type PricePoint = [t: number, price: number];

export interface PriceLast {
  /** unix seconds (Pyth publish time) */
  t: number;
  price: number;
  conf: number;
}

export interface PriceSeries {
  /** Sorted by time, unique timestamps. */
  points: PricePoint[];
  last: PriceLast | null;
}

export interface PriceSeriesOptions {
  /** false = don't subscribe (returns whatever is cached). Default true. */
  enabled?: boolean;
  /** Backfill only the last N seconds: from = max(fromUnixSec, now - N). */
  lookbackSec?: number;
  /** Upper bound for the backfill (settled battles); sent as `&to=`. */
  toUnixSec?: number | null;
}

const POLL_MS = 2000;
const POLL_MISSING_MS = 10_000;
const MAX_POINTS = 4000;
const GAP_SEC = 20;

interface Want {
  from: number;
  to: number | null;
  refs: number;
  fails: number;
  timer: ReturnType<typeof setTimeout> | null;
}

interface AssetState {
  map: Map<number, number>;
  snap: PriceSeries;
  subs: number;
  wants: Map<string, Want>;
  done: Set<string>;
  busy: Set<string>;
}

const EMPTY: PriceSeries = { points: [], last: null };
const states = new Map<Asset, AssetState>();
const listeners = new Set<() => void>();
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let pollBusy = false;
let priceMissing = false;
let visHooked = false;

const nowSec = () => Date.now() / 1000;

function emit() {
  listeners.forEach((l) => l());
}

function state(asset: Asset): AssetState {
  let s = states.get(asset);
  if (!s) {
    s = { map: new Map(), snap: EMPTY, subs: 0, wants: new Map(), done: new Set(), busy: new Set() };
    states.set(asset, s);
  }
  return s;
}

function rebuild(s: AssetState, last: PriceLast | null) {
  let keys = Array.from(s.map.keys()).sort((a, b) => a - b);
  if (keys.length > MAX_POINTS) {
    for (const k of keys.slice(0, keys.length - MAX_POINTS)) s.map.delete(k);
    keys = keys.slice(keys.length - MAX_POINTS);
  }
  const points: PricePoint[] = keys.map((k) => [k, s.map.get(k) as number]);
  s.snap = { points, last: last ?? s.snap.last };
}

function num(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : NaN;
}

const secs = (t: number) => (t > 1e12 ? t / 1000 : t);

// ---------- history backfill ----------

let historyMissing = false;

async function fetchHistory(asset: Asset, from: number, to: number | null): Promise<boolean> {
  const s = state(asset);
  try {
    const q = `asset=${asset}&from=${Math.floor(from)}${to != null ? `&to=${Math.ceil(to)}` : ""}`;
    const res = await fetch(`/api/live/history?${q}`, { cache: "no-store" });
    historyMissing = res.status === 404;
    if (!res.ok) return false;
    const json = (await res.json()) as { points?: unknown };
    const raw = Array.isArray(json.points) ? json.points : [];
    let added = 0;
    for (const p of raw) {
      if (!Array.isArray(p)) continue;
      const t = num(p[0]);
      const v = num(p[1]);
      if (!Number.isFinite(t) || !Number.isFinite(v) || v <= 0) continue;
      s.map.set(secs(t), v);
      added++;
    }
    if (added === 0) return false;
    rebuild(s, null);
    emit();
    return true;
  } catch {
    return false;
  }
}

async function loadWant(asset: Asset, key: string) {
  const s = state(asset);
  const want = s.wants.get(key);
  if (!want || s.done.has(key) || s.busy.has(key)) return;
  s.busy.add(key);
  const ok = await fetchHistory(asset, want.from, want.to);
  s.busy.delete(key);
  if (ok) {
    s.done.add(key);
    want.fails = 0;
    return;
  }
  if (!s.wants.has(key)) return;
  // No ticks stored yet: back off 15s, 30s, 60s, 2min. Route not deployed (404): 1min, then 5min.
  want.fails++;
  if (want.timer) clearTimeout(want.timer);
  const wait = historyMissing
    ? (want.fails > 1 ? 300_000 : 60_000)
    : Math.min(120_000, 15_000 * 2 ** Math.min(3, want.fails - 1));
  want.timer = setTimeout(() => {
    want.timer = null;
    void loadWant(asset, key);
  }, wait);
}

// ---------- live ticks ----------

function wantedAssets(): Asset[] {
  return Array.from(states.entries())
    .filter(([, s]) => s.subs > 0)
    .map(([a]) => a)
    .sort();
}

async function poll() {
  pollTimer = null;
  const assets = wantedAssets();
  if (assets.length === 0) return;
  if (document.visibilityState !== "hidden" && !pollBusy) {
    pollBusy = true;
    try {
      const res = await fetch(`/api/price?assets=${assets.join(",")}`, { cache: "no-store" });
      priceMissing = res.status === 404;
      if (res.ok) {
        const json = (await res.json()) as {
          prices?: Record<string, { price?: unknown; conf?: unknown; publishTime?: unknown } | null>;
        };
        let changed = false;
        for (const a of assets) {
          const tick = json.prices?.[a];
          if (!tick) continue;
          const price = num(tick.price);
          if (!Number.isFinite(price) || price <= 0) continue;
          const pt = num(tick.publishTime);
          const t = Number.isFinite(pt) && pt > 0 ? secs(pt) : Math.round(nowSec());
          const s = state(a);
          const prev = s.snap.last;
          if (prev && prev.t === t && prev.price === price) continue;
          const conf = num(tick.conf);
          s.map.set(t, price);
          rebuild(s, { t, price, conf: Number.isFinite(conf) ? conf : 0 });
          changed = true;
        }
        if (changed) emit();
      }
    } catch {
      // network blip: keep what we have
    } finally {
      pollBusy = false;
    }
  }
  if (wantedAssets().length > 0 && !pollTimer) pollTimer = setTimeout(poll, priceMissing ? POLL_MISSING_MS : POLL_MS);
}

function onVisibility() {
  if (document.visibilityState !== "visible") return;
  // Fill the gap left while the tab slept, then tick again right away.
  for (const [asset, s] of states) {
    if (s.subs === 0) continue;
    const last = s.snap.points[s.snap.points.length - 1];
    if (last && nowSec() - last[0] > GAP_SEC) void fetchHistory(asset, last[0], null);
  }
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
  void poll();
}

function subscribeAsset(asset: Asset, from: number | null, to: number | null, lookbackSec: number) {
  const s = state(asset);
  s.subs++;
  let key: string | null = null;
  let f = from;
  if (lookbackSec > 0) {
    // 5-minute buckets so neighbors on the same asset share one backfill.
    const recent = Math.floor((nowSec() - lookbackSec) / 300) * 300;
    f = Math.max(from ?? 0, recent);
  }
  if (f != null && Number.isFinite(f) && f > 0) {
    key = `${Math.floor(f)}:${to != null ? Math.ceil(to) : ""}`;
    const w = s.wants.get(key);
    if (w) w.refs++;
    else s.wants.set(key, { from: f, to, refs: 1, fails: 0, timer: null });
    void loadWant(asset, key);
  }
  if (!visHooked) {
    document.addEventListener("visibilitychange", onVisibility);
    visHooked = true;
  }
  if (!pollTimer && !pollBusy) void poll();
  return () => {
    s.subs = Math.max(0, s.subs - 1);
    if (key) {
      const w = s.wants.get(key);
      if (w && --w.refs <= 0) {
        if (w.timer) clearTimeout(w.timer);
        s.wants.delete(key);
      }
    }
    if (wantedAssets().length === 0) {
      if (pollTimer) clearTimeout(pollTimer);
      pollTimer = null;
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

const serverSnap = () => EMPTY;

/** Listen to any series change (pair with getPriceSeries). */
export function subscribePriceSeries(l: () => void) {
  return subscribe(l);
}

/** Current cached series for an asset (no subscription). */
export function getPriceSeries(asset: Asset): PriceSeries {
  return states.get(asset)?.snap ?? EMPTY;
}

/**
 * Live + backfilled price points for `asset` since `fromUnixSec`:
 * `{ points: [unixSec, price][], last }`. Empty until real data arrives.
 */
export function usePriceSeries(
  asset: Asset | null | undefined,
  fromUnixSec?: number | null,
  opts: PriceSeriesOptions = {},
): PriceSeries {
  const enabled = opts.enabled ?? true;
  const lookback = opts.lookbackSec ?? 0;
  const from = fromUnixSec != null && Number.isFinite(fromUnixSec) ? Math.floor(fromUnixSec) : null;
  const to = opts.toUnixSec != null && Number.isFinite(opts.toUnixSec) ? Math.ceil(opts.toUnixSec) : null;
  useEffect(() => {
    if (!asset || !enabled) return;
    return subscribeAsset(asset, from, to, lookback);
  }, [asset, enabled, from, to, lookback]);
  return useSyncExternalStore(subscribe, () => (asset ? getPriceSeries(asset) : EMPTY), serverSnap);
}
