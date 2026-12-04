"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { MarketReel } from "./types";

/**
 * The Kalshi sheet, openable from anywhere on any market ticker:
 *   openKalshiSheet({ ticker: "KXFEDDECISION-26DEC-H25", side: "yes" })
 * <KalshiSheetHost /> (components/reels/KalshiSheet) renders it; mounting several hosts is
 * safe, only the first one mounted draws.
 */

export type KalshiSide = "yes" | "no";

/** What the opener already knows, shown until the live quote lands. */
export type KalshiPreview = Partial<Pick<MarketReel, "title" | "hook" | "yes_price" | "no_price" | "kalshi_url" | "close_time" | "volume_24h">>;

export interface KalshiSheetRequest {
  ticker: string;
  side: KalshiSide;
  preview?: KalshiPreview;
}

let current: KalshiSheetRequest | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};

export function openKalshiSheet(req: { ticker: string; side?: KalshiSide; preview?: KalshiPreview }) {
  current = { ticker: req.ticker.toUpperCase(), side: req.side ?? "yes", preview: req.preview };
  emit();
}

export function closeKalshiSheet() {
  if (!current) return;
  current = null;
  emit();
}

export function setKalshiSide(side: KalshiSide) {
  if (!current || current.side === side) return;
  current = { ...current, side };
  emit();
}

export function useKalshiSheetRequest(): KalshiSheetRequest | null {
  return useSyncExternalStore(subscribe, () => current, () => null);
}

const hosts: symbol[] = [];
const hostSubs = new Set<() => void>();
const hostEmit = () => hostSubs.forEach((f) => f());
const hostSubscribe = (cb: () => void) => {
  hostSubs.add(cb);
  return () => void hostSubs.delete(cb);
};

/** True for the first mounted <KalshiSheetHost />, so a second host never doubles the sheet. */
export function useSheetHostTurn(): boolean {
  const [id] = useState(() => Symbol("kalshi-sheet-host"));
  useEffect(() => {
    hosts.push(id);
    hostEmit();
    return () => {
      const i = hosts.indexOf(id);
      if (i >= 0) hosts.splice(i, 1);
      hostEmit();
    };
  }, [id]);
  return useSyncExternalStore(hostSubscribe, () => hosts[0] === id, () => false);
}
