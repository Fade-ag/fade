import { getPythQuotes } from "@/lib/quotes/server";
import { symbolForTicker } from "@/lib/quotes/types";
import { HttpError } from "@/lib/server/http";
import { DEFAULT_WATCHLIST, TICKER_RE, WATCHLIST_MAX } from "../types";
import { dbFailed, portfolioDb } from "./auth";

/**
 * user_watchlist (service role only, reached through /api/watchlist with an identity token).
 * A user with no rows sees DEFAULT_WATCHLIST; the first edit saves the defaults plus the change.
 * Battle assets are crypto; every other ticker is a US equity (Pyth `Equity.US.<T>/USD`).
 */

export interface Watchlist {
  tickers: string[];
  isDefault: boolean;
}

export function normalizeTicker(raw: unknown): string | null {
  const t = String(raw ?? "").trim().replace(/^\$/, "").toUpperCase();
  return TICKER_RE.test(t) ? t : null;
}

export async function getWatchlist(userId: string): Promise<Watchlist> {
  const { data, error } = await portfolioDb()
    .from("user_watchlist")
    .select("ticker")
    .eq("privy_user_id", userId)
    .order("added_at", { ascending: true })
    .limit(WATCHLIST_MAX);
  if (error) throw dbFailed("watchlist read", error);
  const tickers = (data ?? []).map((r) => String(r.ticker));
  return tickers.length ? { tickers, isDefault: false } : { tickers: [...DEFAULT_WATCHLIST], isDefault: true };
}

async function save(userId: string, tickers: string[]) {
  if (!tickers.length) return;
  const base = Date.now();
  const rows = tickers.map((ticker, i) => ({
    privy_user_id: userId,
    ticker,
    added_at: new Date(base + i).toISOString(),
  }));
  const { error } = await portfolioDb()
    .from("user_watchlist")
    .upsert(rows, { onConflict: "privy_user_id,ticker", ignoreDuplicates: true });
  if (error) throw dbFailed("watchlist write", error);
}

/** Adds a ticker that has a real live price right now (422 otherwise). */
export async function addTicker(userId: string, ticker: string): Promise<Watchlist> {
  const cur = await getWatchlist(userId);
  if (cur.tickers.includes(ticker)) {
    if (cur.isDefault) await save(userId, cur.tickers);
    return { tickers: cur.tickers, isDefault: false };
  }
  if (cur.tickers.length >= WATCHLIST_MAX) throw new HttpError(409, `watchlist full: ${WATCHLIST_MAX} max`);
  const [q] = await getPythQuotes([symbolForTicker(ticker)]);
  if (!q || q.price == null) throw new HttpError(422, `no live price for ${ticker}`);
  await save(userId, cur.isDefault ? [...cur.tickers, ticker] : [ticker]);
  return getWatchlist(userId);
}

/** Removing the last ticker brings the defaults back. */
export async function removeTicker(userId: string, ticker: string): Promise<Watchlist> {
  const cur = await getWatchlist(userId);
  if (!cur.tickers.includes(ticker)) return cur;
  if (cur.isDefault) {
    await save(userId, cur.tickers.filter((t) => t !== ticker));
    return getWatchlist(userId);
  }
  const { error } = await portfolioDb().from("user_watchlist").delete().eq("privy_user_id", userId).eq("ticker", ticker);
  if (error) throw dbFailed("watchlist delete", error);
  return getWatchlist(userId);
}
