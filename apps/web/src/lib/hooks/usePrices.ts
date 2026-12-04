"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { Asset, PriceTick } from "@/lib/types";

/**
 * Shared Pyth price poller (/api/price, ~2s). Components subscribe to the assets they
 * show; one request covers all of them. Pauses while the tab is hidden.
 */

const POLL_MS = 2000;
const HISTORY = 120;

export interface PricePoint {
  t: number;
  p: number;
}

interface Store {
  prices: Partial<Record<Asset, PriceTick>>;
  history: Partial<Record<Asset, PricePoint[]>>;
}

let store: Store = { prices: {}, history: {} };
const wanted = new Map<Asset, number>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let inflight = false;

function emit() {
  listeners.forEach((l) => l());
}

async function poll() {
  if (inflight || wanted.size === 0 || document.visibilityState === "hidden") return;
  inflight = true;
  try {
    const res = await fetch(`/api/price?assets=${[...wanted.keys()].sort().join(",")}`, { cache: "no-store" });
    if (!res.ok) return;
    const json = (await res.json()) as { prices?: Partial<Record<Asset, PriceTick>> };
    if (!json.prices) return;
    const prices = { ...store.prices };
    const history = { ...store.history };
    for (const [asset, tick] of Object.entries(json.prices) as [Asset, PriceTick][]) {
      if (!tick || !Number.isFinite(Number(tick.price))) continue;
      const t = { price: Number(tick.price), conf: Number(tick.conf) || 0, publishTime: Number(tick.publishTime) || 0 };
      prices[asset] = t;
      const prev = history[asset] ?? [];
      const last = prev[prev.length - 1];
      if (!last || last.t !== t.publishTime || last.p !== t.price) {
        history[asset] = [...prev, { t: t.publishTime || prev.length, p: t.price }].slice(-HISTORY);
      }
    }
    store = { prices, history };
    emit();
  } catch {
    // network blip: keep the last prices
  } finally {
    inflight = false;
  }
}

function want(assets: Asset[]) {
  let added = false;
  for (const a of assets) {
    const n = wanted.get(a) ?? 0;
    if (n === 0) added = true;
    wanted.set(a, n + 1);
  }
  if (timer == null) {
    timer = setInterval(poll, POLL_MS);
    document.addEventListener("visibilitychange", poll);
  }
  if (added) void poll();
  return () => {
    for (const a of assets) {
      const n = (wanted.get(a) ?? 1) - 1;
      if (n <= 0) wanted.delete(a);
      else wanted.set(a, n);
    }
    if (wanted.size === 0 && timer != null) {
      clearInterval(timer);
      timer = null;
      document.removeEventListener("visibilitychange", poll);
    }
  };
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

const getSnapshot = () => store;
const EMPTY: Store = { prices: {}, history: {} };
const getServerSnapshot = () => EMPTY;

/** Live prices for `assets` (pass a stable, joined key to avoid churn). */
export function usePrices(assets: Asset[]): Partial<Record<Asset, PriceTick>> {
  const key = [...assets].sort().join(",");
  useEffect(() => (key ? want(key.split(",") as Asset[]) : undefined), [key]);
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot).prices;
}

export function usePrice(asset: Asset | null | undefined): number | null {
  const prices = usePrices(asset ? [asset] : []);
  return asset ? (prices[asset]?.price ?? null) : null;
}

/** Points seen since this tab started polling (for the live trace). */
export function usePriceHistory(asset: Asset): PricePoint[] {
  useEffect(() => want([asset]), [asset]);
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot).history[asset] ?? NO_POINTS;
}
const NO_POINTS: PricePoint[] = [];
