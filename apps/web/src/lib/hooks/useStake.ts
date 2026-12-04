"use client";

import { useEffect, useSyncExternalStore } from "react";

/** The quick-bet amount, shared by every reel and the battle dock, remembered across visits. */

export type StakeChoice = 10 | 25 | 100 | 500 | "max";
export const STAKES: StakeChoice[] = [10, 25, 100, 500, "max"];

const KEY = "fade:stake";
let choice: StakeChoice = 25;
let loaded = false;
const listeners = new Set<() => void>();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  const raw = window.localStorage.getItem(KEY);
  const parsed: StakeChoice | null = raw === "max" ? "max" : ([10, 25, 100, 500] as const).find((v) => String(v) === raw) ?? null;
  if (parsed != null && parsed !== choice) {
    choice = parsed;
    listeners.forEach((l) => l());
  }
}

export function setStake(next: StakeChoice) {
  choice = next;
  if (typeof window !== "undefined") window.localStorage.setItem(KEY, String(next));
  listeners.forEach((l) => l());
}

/** [choice, resolved dollars] — "max" resolves to the tUSDC balance (cents, floored). */
export function useStake(balance: number | null): [StakeChoice, number, (c: StakeChoice) => void] {
  useEffect(load, []);
  const c = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => choice,
    () => 25 as StakeChoice,
  );
  const amount = c === "max" ? Math.floor(Math.max(0, balance ?? 0) * 100) / 100 : c;
  return [c, amount, setStake];
}
