"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { LiveMarket } from "./types";

/**
 * Live Kalshi odds for one market: polls GET /api/reels/market/[ticker] (CDN-cached 10 s)
 * every 12 s while something on screen uses it and the tab is visible. One poll per ticker,
 * however many components ask. A null ticker idles.
 */

const POLL_MS = 12_000;

export interface MarketState {
  market: LiveMarket | null;
  loading: boolean;
  /** The last read failed and there is nothing to show (unknown ticker, offline). */
  error: boolean;
}

interface Slot {
  snap: MarketState;
  subs: Set<() => void>;
  timer: ReturnType<typeof setInterval> | null;
  busy: boolean;
  at: number;
}

const IDLE: MarketState = { market: null, loading: false, error: false };
const slots = new Map<string, Slot>();
let watching = false;

function slot(t: string): Slot {
  let s = slots.get(t);
  if (!s) {
    s = { snap: { market: null, loading: true, error: false }, subs: new Set(), timer: null, busy: false, at: 0 };
    slots.set(t, s);
  }
  return s;
}

function update(s: Slot, next: Partial<MarketState>) {
  s.snap = { ...s.snap, ...next };
  for (const f of s.subs) f();
}

async function load(t: string) {
  const s = slot(t);
  if (s.busy || document.visibilityState === "hidden") return;
  s.busy = true;
  try {
    const r = await fetch(`/api/reels/market/${encodeURIComponent(t)}`);
    if (r.ok) update(s, { market: (await r.json()) as LiveMarket, loading: false, error: false });
    else update(s, { loading: false, error: !s.snap.market });
  } catch {
    update(s, { loading: false, error: !s.snap.market });
  } finally {
    s.busy = false;
    s.at = Date.now();
  }
}

function watchVisibility() {
  if (watching) return;
  watching = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    for (const [t, s] of slots) if (s.subs.size && Date.now() - s.at > POLL_MS / 2) void load(t);
  });
}

function subscribe(t: string, cb: () => void) {
  const s = slot(t);
  s.subs.add(cb);
  watchVisibility();
  if (!s.timer) {
    if (Date.now() - s.at > POLL_MS / 2) void load(t);
    s.timer = setInterval(() => void load(t), POLL_MS);
  }
  return () => {
    s.subs.delete(cb);
    if (!s.subs.size && s.timer) {
      clearInterval(s.timer);
      s.timer = null;
    }
  };
}

export function useMarket(ticker: string | null | undefined): MarketState {
  const t = ticker ? ticker.toUpperCase() : null;
  const sub = useCallback((cb: () => void) => (t ? subscribe(t, cb) : () => {}), [t]);
  return useSyncExternalStore(
    sub,
    () => (t ? slot(t).snap : IDLE),
    () => IDLE,
  );
}
