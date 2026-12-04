import { kalshiMarketUrl } from "./href";
import { makeHook } from "./hookline";
import { buyPrices, isTradable, mid, type Quote } from "./kalshi";
import { tagsFor } from "./tags";
import type { ChartPoint, MarketReel } from "./types";

/** A market_reels row as written (updated_at comes from the table). Pure: shared by the cron route and the seed script. */
export type ReelRow = Omit<MarketReel, "updated_at">;

export interface EventLite {
  event_ticker: string;
  series_ticker: string;
  title: string;
  sub_title: string;
  category: string;
}

export interface SeriesLite {
  title?: string;
  tags?: string[];
}

/** Never show a market priced like a coin already landed: mid between 4¢ and 96¢. */
const MID_BAND: [number, number] = [4, 96];

/** The event's most-traded open market with a live two-sided book, or null. */
export function pickMarket(markets: Quote[], nowMs: number, minCloseMs: number): Quote | null {
  let best: Quote | null = null;
  for (const q of markets) {
    if (!isTradable(q, nowMs, minCloseMs)) continue;
    const m = mid(q);
    if (m < MID_BAND[0] || m > MID_BAND[1]) continue;
    if (q.volume24h <= 0) continue;
    if (!best || q.volume24h > best.volume24h) best = q;
  }
  return best;
}

/**
 * One reel per game: a game's winner, spread, total and prop events share the second ticker
 * segment (KXNFLGAME-26DEC03KCLAR, KXNFLTEAMFIRSTTD-26DEC03KCLAR-KC).
 */
export function groupKey(eventTicker: string, sports: boolean): string {
  const seg = eventTicker.split("-")[1];
  return sports && seg ? `game:${seg}` : eventTicker;
}

/** True when another market of the event has the same title (ranges, thresholds). */
export function siblingsShareTitle(markets: { ticker: string; title: string }[], q: { ticker: string; title: string }): boolean {
  return markets.some((m) => m.ticker !== q.ticker && m.title === q.title);
}

/**
 * Kalshi's own words: the market title, plus the outcome when sibling markets share that
 * title ("Bitcoin price on Dec 4, 2026?" · "$49,000 or above").
 */
export function reelTitle(q: Pick<Quote, "title" | "yes_sub_title">, ev: Pick<EventLite, "title">, siblingsShareTitle: boolean): string {
  const clean = (s: string) => s.replace(/\*+/g, "").replace(/\s+/g, " ").trim();
  const t = clean(q.title || ev.title);
  const sub = clean(q.yes_sub_title);
  return siblingsShareTitle && sub && !/^yes$/i.test(sub) ? `${t} · ${sub}` : t;
}

/**
 * When sibling markets share a title, the hook has to say which outcome this one is: a word
 * of the outcome label or the leading digits of its number ("$49,000 or above" -> "49").
 */
export function hookNamesOutcome(hook: string, yesSub: string): boolean {
  const h = hook.toUpperCase();
  const stop = /^(?:ABOVE|BELOW|OVER|UNDER|MORE|LESS|THAN|THE|AND|YES|BEFORE|AFTER|LEAST|WITHIN)$/;
  const wordsOk = (yesSub.toUpperCase().match(/[A-Z]{3,}/g) ?? []).filter((w) => !stop.test(w));
  const nums = (yesSub.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, "").replace(/^0\.0*/, "").slice(0, 2));
  return wordsOk.some((w) => h.includes(w)) || nums.some((n) => n && h.replace(/,/g, "").includes(n));
}

export function reelTags(q: Quote, ev: EventLite, series?: SeriesLite | null): string[] {
  return tagsFor({
    text: [q.title, q.yes_sub_title, ev.title, ev.sub_title, series?.title ?? ""],
    category: ev.category,
    seriesTags: series?.tags ?? null,
  });
}

export function reelHook(q: Quote, ev: EventLite): string {
  return makeHook({
    title: q.title,
    yesSub: q.yes_sub_title,
    eventTitle: ev.title,
    eventSub: ev.sub_title,
    seriesTicker: ev.series_ticker,
    category: ev.category,
    when: q.expected_at ?? q.close_time,
  });
}

/** Live numbers from a quote: what YES / NO cost now, whole contracts traded. */
export function quoteFields(q: Quote) {
  const { yes, no } = buyPrices(q);
  return {
    yes_price: yes,
    no_price: no,
    volume: Math.round(q.volume),
    volume_24h: Math.round(q.volume24h),
    close_time: q.close_time,
  };
}

export function buildReel(
  q: Quote,
  ev: EventLite,
  opts: { title: string; hook: string; tags: string[]; rank: number | null; active: boolean; chart: ChartPoint[] | null; video_url?: string | null; embed_url?: string | null },
): ReelRow {
  return {
    ticker: q.ticker,
    event_ticker: ev.event_ticker,
    series_ticker: ev.series_ticker,
    title: opts.title,
    hook: opts.hook,
    ...quoteFields(q),
    tags: opts.tags,
    video_url: opts.video_url ?? null,
    embed_url: opts.embed_url ?? null,
    kalshi_url: kalshiMarketUrl(ev.series_ticker, ev.event_ticker),
    active: opts.active,
    rank: opts.rank,
    chart: opts.chart,
  };
}
