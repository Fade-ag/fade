import { getPythQuotes } from "@/lib/quotes/server";
import { brokerageHoldings, type BrokerageResult } from "@/lib/server/brokerage/snaptrade";
import { env } from "@/lib/server/env";
import { describeError } from "@/lib/server/http";
import type { PrivyIdentity } from "@/lib/server/privy";
import { fadeCountsInNetWorth, totalsOf } from "../math";
import type { Holding, PortfolioResponse } from "../types";
import { fadeHoldings } from "./fade";
import { writeSnapshot } from "./snapshots";
import { BASE58, walletHoldings } from "./wallet";
import { getWatchlist, type Watchlist } from "./watchlist";

/**
 * One signed-in portfolio: WALLET · MAINNET (every linked Solana wallet), FADE positions,
 * brokerage positions (SnapTrade, live) and the watchlist. Writes a net-worth snapshot
 * (>= 5 min apart) when every counted source answered, so the chart never dips on an outage.
 */

const MAX_WALLETS = 10;

function settled<T>(r: PromiseSettledResult<T>, what: string): T | null {
  if (r.status === "fulfilled") return r.value;
  console.warn(`[portfolio] ${what}: ${describeError(r.reason)}`);
  return null;
}

const liveSymbol = (h: Holding) =>
  h.liveAsset ? `Crypto.${h.liveAsset}/USD` : h.liveTicker ? `Equity.US.${h.liveTicker}/USD` : null;

/**
 * Pins each movable holding to its Pyth quote (for live re-pricing on the client) and gives
 * brokerage stocks their 24h change + session from the same quote.
 */
async function attachLive(holdings: Holding[]): Promise<Holding[]> {
  const symbols = [...new Set(holdings.map(liveSymbol).filter((s): s is string => !!s))];
  if (!symbols.length) return holdings;
  const quotes = await getPythQuotes(symbols).catch(() => []);
  const bySymbol = new Map(quotes.map((q) => [q.symbol, q]));
  return holdings.map((h) => {
    const symbol = liveSymbol(h);
    const q = symbol ? bySymbol.get(symbol) : undefined;
    if (!symbol || !q) return h;
    const out: Holding = { ...h, live: q.price != null && q.price > 0 ? { symbol, px: q.price } : null };
    if (h.source === "brokerage" && h.liveTicker) {
      out.change24hPct = q.change24hPct;
      out.market = q.market;
    }
    return out;
  });
}

export async function loadPortfolio(user: PrivyIdentity, opts: { fresh?: boolean } = {}): Promise<PortfolioResponse> {
  const wallets = [...new Set(user.solanaWallets)].filter((w) => BASE58.test(w)).slice(0, MAX_WALLETS);
  const [w, f, b, wl] = await Promise.allSettled([
    walletHoldings(wallets),
    fadeHoldings(wallets),
    brokerageHoldings(user.userId, opts),
    getWatchlist(user.userId),
  ]);
  const wallet = settled(w, "wallet");
  const fade = settled(f, "fade");
  const brokerage: BrokerageResult = settled(b, "brokerage") ?? { state: "error", holdings: [], accounts: 0 };
  const watchlist: Watchlist | null = settled(wl, "watchlist");

  const holdings = await attachLive([...(wallet?.holdings ?? []), ...(fade ?? []), ...brokerage.holdings]);
  const countFade = fadeCountsInNetWorth(env("NEXT_PUBLIC_SOLANA_CLUSTER"));
  const totals = totalsOf(holdings, { countFade });

  const walletOk = !!wallet && wallet.failed === 0;
  const complete = walletOk && brokerage.state !== "error" && (!countFade || fade != null);
  const snapshot =
    complete && totals.value > 0
      ? await writeSnapshot(user.userId, totals.value, {
          wallet: Math.round(totals.parts.wallet * 100) / 100,
          brokerage: Math.round(totals.parts.brokerage * 100) / 100,
          fade: Math.round(totals.parts.fade * 100) / 100,
        })
      : false;

  return {
    wallets,
    holdings,
    totals,
    watchlist: watchlist ?? { tickers: [], isDefault: true },
    status: { wallet: walletOk ? "ok" : "error", fade: fade ? "ok" : "error", brokerage: brokerage.state },
    snapshot,
    asOf: Date.now(),
  };
}
