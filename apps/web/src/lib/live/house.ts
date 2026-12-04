"use client";

import { supabaseBrowser } from "@/lib/supabase/client";

/**
 * House wallets (scripts/rolling-markets.ts seeds every 1H BLITZ pot from one). Their bets are
 * real on-chain bets, but not players: kept off the tape and the bet alerts (and, in SQL, the
 * leaderboard). Loaded once per visit from `house_wallets`.
 */
let known = new Set<string>();
let loading: Promise<Set<string>> | null = null;

export function houseWallets(): Promise<Set<string>> {
  if (!loading) {
    const sb = supabaseBrowser();
    loading = sb
      ? Promise.resolve(sb.from("house_wallets").select("wallet"))
          .then(({ data }) => (known = new Set((data ?? []).map((r: { wallet: string }) => r.wallet))))
          .catch(() => known)
      : Promise.resolve(known);
  }
  return loading;
}

/** Synchronous check against what has loaded so far (starts the load on first use). */
export function isHouseWallet(wallet: string): boolean {
  void houseWallets();
  return known.has(wallet);
}
