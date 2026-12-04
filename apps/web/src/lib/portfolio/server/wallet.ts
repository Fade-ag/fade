import { describeError } from "@/lib/server/http";
import { SOL_MINT, tokenLiveAsset, tokenTags, isBattleAsset } from "../tags";
import type { Holding } from "../types";
import { walletRaw, type RawToken } from "./helius";
import { jupiterPrices } from "./jupiter";

/**
 * WALLET · MAINNET: every SPL token + SOL across the user's linked wallets, priced by
 * Jupiter. Hidden: unpriced (Jupiter's spam/illiquid filter), dust under $1, tokens whose
 * pools are too thin to mean anything (< $1k), and bags worth more than the token's whole
 * pool (airdropped spam that can't be sold at that price).
 */

export const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MIN_USD = 1;
const MIN_LIQUIDITY = 1_000;
const MAX_PRICED_BATCHES = 4;

interface Merged {
  mint: string;
  amount: number;
  symbol: string;
  name: string;
  heliusUsd: number;
}

const units = (t: Pick<RawToken, "raw" | "decimals">) => Number(t.raw) / 10 ** t.decimals;

export async function walletHoldings(owners: string[]): Promise<{ holdings: Holding[]; failed: number }> {
  const results = await Promise.all(
    owners.map((o) =>
      walletRaw(o).catch((e) => {
        console.warn(`[portfolio] wallet ${o.slice(0, 4)}…: ${describeError(e)}`);
        return null;
      }),
    ),
  );
  const failed = results.filter((r) => !r).length;

  const merged = new Map<string, Merged>();
  const add = (m: Merged) => {
    const prev = merged.get(m.mint);
    if (prev) {
      prev.amount += m.amount;
      prev.heliusUsd += m.heliusUsd;
    } else merged.set(m.mint, { ...m });
  };
  for (const r of results) {
    if (!r) continue;
    if (r.lamports > 0) add({ mint: SOL_MINT, amount: r.lamports / 1e9, symbol: "SOL", name: "Solana", heliusUsd: 0 });
    for (const t of r.tokens) {
      const sol = t.mint === SOL_MINT;
      add({
        mint: t.mint,
        amount: units(t),
        symbol: sol ? "SOL" : t.symbol || `${t.mint.slice(0, 4)}…`,
        name: sol ? "Solana" : t.name || t.symbol,
        heliusUsd: t.heliusUsd ?? 0,
      });
    }
  }
  if (!merged.size) return { holdings: [], failed };

  // Price SOL first, then what Helius already thinks is worth something, then the long tail.
  const order = [...merged.values()].sort(
    (a, b) => Number(b.mint === SOL_MINT) - Number(a.mint === SOL_MINT) || b.heliusUsd - a.heliusUsd,
  );
  const prices = await jupiterPrices(
    order.map((m) => m.mint),
    { maxBatches: MAX_PRICED_BATCHES },
  );

  const holdings: Holding[] = [];
  for (const m of order) {
    const p = prices.get(m.mint);
    if (!p) continue;
    const value = m.amount * p.usd;
    if (!(value >= MIN_USD)) continue;
    // A bag bigger than the token's whole pool can't be sold at that price (airdropped spam): not counted.
    if (p.liquidity != null && (p.liquidity < MIN_LIQUIDITY || value > p.liquidity)) continue;
    const tags = tokenTags(m.symbol, m.mint);
    const stockTag = tags[0] && !isBattleAsset(tags[0]) && m.mint.startsWith("Xs") ? tags[0] : null;
    holdings.push({
      id: `wallet:${m.mint}`,
      source: "wallet",
      symbol: m.symbol,
      name: m.name,
      amount: m.amount,
      price: p.usd,
      value,
      change24hPct: p.change24h,
      tags,
      priceSource: "jupiter",
      market: "24/7",
      network: "mainnet",
      liveAsset: tokenLiveAsset(m.symbol, m.mint),
      liveTicker: stockTag,
      mint: m.mint,
    });
  }
  holdings.sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  return { holdings, failed };
}
