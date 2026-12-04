import { reelTitle, siblingsShareTitle, quoteFields } from "./build";
import { kalshiMarketUrl } from "./href";
import { getEvent, getQuote, isTradable } from "./kalshi";
import { getReelRow } from "./server";
import type { LiveMarket } from "./types";

export { TICKER_RE } from "./href";

/** One market, live from Kalshi; title and link from our row when it's in the feed, else from Kalshi's event. */
export async function liveMarket(ticker: string): Promise<LiveMarket | null> {
  const [q, row] = await Promise.all([getQuote(ticker, { timeoutMs: 6_000, retries: 1 }), getReelRow(ticker)]);
  if (!q) return null;
  let title = row?.title ?? null;
  let url = row?.kalshi_url ?? null;
  if (!title || !url) {
    const ev = await getEvent(q.event_ticker);
    if (!ev) return null;
    title ??= reelTitle(q, ev, siblingsShareTitle(ev.markets, q));
    url ??= kalshiMarketUrl(ev.series_ticker, ev.event_ticker);
  }
  const f = quoteFields(q);
  // An empty side asks 100¢ (or 0): show the last trade instead, else our last synced price.
  const sane = (v: number) => v > 0 && v < 100;
  const asks = sane(f.yes_price) && sane(f.no_price);
  const last = Math.round(q.last);
  const [yes, no] = asks
    ? [f.yes_price, f.no_price]
    : sane(last)
      ? [last, 100 - last]
      : row && sane(row.yes_price) && sane(row.no_price)
        ? [row.yes_price, row.no_price]
        : [f.yes_price, f.no_price];
  return {
    ticker: q.ticker,
    event_ticker: q.event_ticker,
    title,
    hook: row?.hook ?? null,
    yes_price: yes,
    no_price: no,
    priced: asks ? "ask" : "last",
    volume_24h: f.volume_24h,
    close_time: f.close_time,
    tradable: isTradable(q, Date.now(), 0),
    kalshi_url: url,
    at: new Date().toISOString(),
  };
}
