import type { Holding, PortfolioTotals } from "./types";

/**
 * Portfolio totals. Pure and isomorphic: the server computes them once per fetch and the
 * client recomputes them on every live tick.
 */

/** FADE positions count toward net worth only once FADE runs on real USDC (mainnet). */
export function fadeCountsInNetWorth(cluster: string | undefined | null): boolean {
  return cluster === "mainnet-beta" || cluster === "mainnet";
}

/** USD a holding moved over 24h at its current size: value - value / (1 + pct). */
export function change24hUsd(value: number, pct: number | null): number {
  if (pct == null || !Number.isFinite(pct) || !Number.isFinite(value) || pct <= -100) return 0;
  return value - value / (1 + pct / 100);
}

export function totalsOf(holdings: Holding[], opts: { countFade: boolean }): PortfolioTotals {
  const parts = { wallet: 0, brokerage: 0, fade: 0 };
  let change = 0;
  for (const h of holdings) {
    const v = h.value ?? 0;
    // Negative = a brokerage DEBT row (margin loan): it lowers net worth.
    if (!Number.isFinite(v) || v === 0) continue;
    if (h.source === "wallet") parts.wallet += v;
    else if (h.source === "brokerage") parts.brokerage += v;
    else if (h.source === "fade") parts.fade += v;
    else continue;
    if (h.source === "fade" && !opts.countFade) continue;
    change += change24hUsd(v, h.change24hPct);
  }
  const value = parts.wallet + parts.brokerage + (opts.countFade ? parts.fade : 0);
  const before = value - change;
  return {
    value,
    change24h: change,
    change24hPct: before > 0 ? (change / before) * 100 : null,
    parts,
  };
}

/** Round to cents for storage and display. */
export const cents = (n: number) => Math.round(n * 100) / 100;
