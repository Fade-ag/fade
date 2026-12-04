import { mapLimit, TtlCache } from "@/lib/portfolio/server/cache";
import { jupiterPrices, xstockFor } from "@/lib/portfolio/server/jupiter";
import { describeError } from "@/lib/server/http";
import { getPrices } from "@/lib/server/prices";
import { FEED_IDS, hermesConfig, isAsset, normalizeFeedId, scaled } from "@/lib/server/pyth";
import type { Asset } from "@/lib/types";
import { canonicalSymbol, kindOf, tickerOf, type PythQuote, type QuoteMarket, type QuoteRange } from "./types";

/**
 * Real quotes for any Pyth symbol (server only). Shared by GET /api/quotes, the portfolio
 * watchlist and the news dock.
 * - BTC/ETH/SOL/HYPE/DOGE: the same path as /api/price (Hermes, then Pyth's onchain accounts).
 * - Any other feed: Hermes latest. The key covers majors (XRP, XAU, EUR/USD…) but not every
 *   feed; a feed Hermes answers "Not entitled" for is remembered for 6h and skipped.
 * - US equities outside the key: the stock's verified xStock on Solana (Jupiter), `source: "xstock"`.
 * 24h change: now vs Pyth's own price 24h ago (Hermes historical), or Jupiter's for xStocks.
 * Market open/closed comes from the feed's Pyth schedule. Nothing is ever made up: no price = null.
 */

// ---------------------------------------------------------------------------
// Hermes
// ---------------------------------------------------------------------------

interface HermesParsed {
  id: string;
  price?: { price: string; expo: number; publish_time: number };
}

interface HermesResult<T> {
  /** HTTP status; 0 = no PYTH_API_KEY, -1 = network error. */
  status: number;
  body: T | null;
  text: string;
}

async function hermesGet<T>(path: string, timeoutMs = 4_000): Promise<HermesResult<T>> {
  const cfg = hermesConfig();
  if (!cfg) return { status: 0, body: null, text: "" };
  try {
    const res = await fetch(`${cfg.endpoint}${path}`, {
      headers: { Authorization: `Bearer ${cfg.apiKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (!res.ok) return { status: res.status, body: null, text: (await res.text().catch(() => "")).slice(0, 300) };
    return { status: res.status, body: (await res.json()) as T, text: "" };
  } catch (e) {
    console.warn(`[quotes] hermes ${path.split("?")[0]}: ${describeError(e)}`);
    return { status: -1, body: null, text: "" };
  }
}

const UNENTITLED_MS = 6 * 3600_000;
const NOT_ENTITLED = /not entitled: feed (?:0x)?([0-9a-f]{64})/i;
const unentitled = new TtlCache<true>(5_000);

/** false = Hermes said our key isn't entitled to this feed (re-checked after 6h). */
export function isEntitled(feedId: string): boolean {
  return unentitled.get(feedId) === undefined;
}

/**
 * GET a Hermes price path for `ids`. Hermes rejects the whole call when one feed is outside
 * the key ("Not entitled: feed <id>"): that feed is remembered and the call retried without it.
 */
async function hermesParsed(
  pathFor: (qs: string) => string,
  ids: string[],
  timeoutMs?: number,
): Promise<{ status: number; parsed: HermesParsed[] }> {
  let want = [...new Set(ids)].filter(isEntitled);
  for (let i = 0; want.length && i < 8; i++) {
    const qs = want.map((id) => `ids[]=${id}`).join("&");
    const r = await hermesGet<{ parsed?: HermesParsed[] }>(pathFor(qs), timeoutMs);
    if (r.status === 403) {
      const bad = NOT_ENTITLED.exec(r.text)?.[1]?.toLowerCase();
      if (!bad || !want.includes(bad)) return { status: 403, parsed: [] };
      unentitled.set(bad, true, UNENTITLED_MS);
      want = want.filter((x) => x !== bad);
      continue;
    }
    return { status: r.status, parsed: r.body?.parsed ?? [] };
  }
  return { status: want.length ? 403 : 200, parsed: [] };
}

function parsedPx(p: HermesParsed): { price: number; at: number } | null {
  if (!p.price) return null;
  const price = scaled(BigInt(p.price.price), p.price.expo);
  return Number.isFinite(price) && price > 0 ? { price, at: p.price.publish_time } : null;
}

// ---------------------------------------------------------------------------
// Feed metadata (id, name, session)
// ---------------------------------------------------------------------------

export interface FeedMeta {
  /** Lowercase hex, no 0x. */
  id: string;
  name: string;
  isOpen: boolean | null;
  /** Unix seconds of the next open/close, when the feed has a schedule. */
  nextChange: number | null;
}

interface FeedRow {
  id: string;
  market_hours?: { is_open?: boolean; next_open?: number | null; next_close?: number | null };
  attributes?: { symbol?: string; description?: string };
}

const ASSET_TYPES: Record<string, string> = {
  Crypto: "crypto",
  Equity: "equity",
  FX: "fx",
  Metal: "metal",
  Commodities: "commodities",
  Rates: "rates",
};

const metas = new TtlCache<FeedMeta | null>(3_000);
const metaFails = new TtlCache<true>(3_000);

/** BTC for `Crypto.BTC/USD` (the five battle assets), else null. */
export function battleAssetOf(symbol: string): Asset | null {
  const m = /^Crypto\.([A-Z]+)\/USD$/.exec(symbol);
  return m && isAsset(m[1]!) ? (m[1] as Asset) : null;
}

/** Search term for Hermes' feed list: `Equity.US.NVDA/USD` -> NVDA, `FX.EUR/USD` -> EUR. */
function queryOf(symbol: string): string {
  const body = symbol.slice(symbol.indexOf(".") + 1).split("/")[0]!;
  return symbol.startsWith("Equity.") ? body.slice(body.indexOf(".") + 1) : body;
}

function metaTtl(m: FeedMeta | null): number {
  if (!m?.nextChange) return 6 * 3600_000;
  // Re-read right after the next open/close so CLOSED flips on time.
  const until = m.nextChange * 1000 - Date.now() + 5_000;
  return Math.max(30_000, Math.min(30 * 60_000, until));
}

/** Pyth metadata for a canonical symbol. null = Pyth has no such feed; undefined = lookup failed. */
export async function feedMeta(symbol: string): Promise<FeedMeta | null | undefined> {
  const asset = battleAssetOf(symbol);
  if (asset) return { id: FEED_IDS[asset], name: asset, isOpen: true, nextChange: null };
  const type = ASSET_TYPES[symbol.slice(0, symbol.indexOf("."))];
  if (!type) return null;
  if (metaFails.get(symbol)) return undefined;
  try {
    return await metas.load(symbol, metaTtl, async () => {
      const r = await hermesGet<FeedRow[]>(`/v2/price_feeds?query=${encodeURIComponent(queryOf(symbol))}&asset_type=${type}`, 5_000);
      if (!r.body) throw new Error(`price_feeds ${r.status}`);
      const want = symbol.toUpperCase();
      const f = r.body.find((x) => x.attributes?.symbol?.toUpperCase() === want);
      if (!f) return null;
      const mh = f.market_hours;
      const isOpen = typeof mh?.is_open === "boolean" ? mh.is_open : null;
      const next = isOpen ? mh?.next_close : mh?.next_open;
      const name = (f.attributes?.description ?? tickerOf(symbol)).replace(/\s*\/\s*US DOLLAR$/i, "").trim();
      return { id: normalizeFeedId(f.id), name, isOpen, nextChange: typeof next === "number" ? next : null };
    });
  } catch (e) {
    console.warn(`[quotes] feed ${symbol}: ${describeError(e)}`);
    metaFails.set(symbol, true, 60_000);
    return undefined;
  }
}

function marketOf(symbol: string, m: FeedMeta | null | undefined): QuoteMarket | null {
  if (kindOf(symbol) === "crypto") return "24/7";
  if (!m || m.isOpen == null) return null;
  if (m.nextChange && Date.now() / 1000 >= m.nextChange) return m.isOpen ? "closed" : "open";
  return m.isOpen ? "open" : "closed";
}

// ---------------------------------------------------------------------------
// Prices
// ---------------------------------------------------------------------------

async function pythLatest(ids: string[]): Promise<Map<string, { price: number; at: number }>> {
  const out = new Map<string, { price: number; at: number }>();
  if (!ids.length) return out;
  const r = await hermesParsed((qs) => `/v2/updates/price/latest?${qs}&parsed=true&encoding=hex`, ids);
  for (const p of r.parsed) {
    const v = parsedPx(p);
    if (v) out.set(normalizeFeedId(p.id), v);
  }
  return out;
}

/** A historical sample counts only if Pyth published within this many seconds of the asked time. */
const SAMPLE_SLACK_SEC = 600;
const historical = new TtlCache<number | null>(30_000);

/**
 * Pyth prices at unix second `t` (Hermes historical), cached per (t, feed): history never
 * changes. A feed with no update near `t` (closed market) has no sample rather than a later one.
 */
export async function pythAt(t: number, ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const missing: string[] = [];
  for (const id of new Set(ids)) {
    const hit = historical.get(`${t}:${id}`);
    if (hit === undefined) missing.push(id);
    else if (hit != null) out.set(id, hit);
  }
  if (!missing.length) return out;
  const r = await hermesParsed((qs) => `/v2/updates/price/${t}?${qs}&parsed=true&encoding=hex`, missing, 5_000);
  const got = new Map<string, number>();
  for (const p of r.parsed) {
    const v = parsedPx(p);
    if (v && Math.abs(v.at - t) <= SAMPLE_SLACK_SEC) got.set(normalizeFeedId(p.id), v.price);
  }
  const settled = r.status === 200 || r.status === 404;
  for (const id of missing) {
    const v = got.get(id) ?? null;
    if (settled) historical.set(`${t}:${id}`, v, v != null ? 24 * 3600_000 : 10 * 60_000);
    if (v != null) out.set(id, v);
  }
  return out;
}

async function xstockPrices(tickers: string[]) {
  const out = new Map<string, { price: number; change: number | null; name: string }>();
  if (!tickers.length) return out;
  const xs = await Promise.all(tickers.map((t) => xstockFor(t).catch(() => null)));
  const mints = xs.filter((x) => x != null).map((x) => x.mint);
  if (!mints.length) return out;
  const jp = await jupiterPrices(mints, { maxBatches: 1 });
  tickers.forEach((t, i) => {
    const x = xs[i];
    const p = x ? jp.get(x.mint) : null;
    if (x && p) out.set(t, { price: p.usd, change: p.change24h, name: x.name });
  });
  return out;
}

const pct = (now: number, before: number | undefined) => (before && before > 0 ? ((now - before) / before) * 100 : null);

async function loadQuotes(symbols: string[]): Promise<PythQuote[]> {
  const nowSec = Math.floor(Date.now() / 1000);
  const battle = symbols.map(battleAssetOf).filter((a): a is Asset => a != null);
  const others = symbols.filter((s) => !battleAssetOf(s));
  const metaList = await mapLimit(others, 6, (s) => feedMeta(s));
  const meta = new Map(others.map((s, i) => [s, metaList[i]]));
  const otherIds = metaList.filter((m): m is FeedMeta => !!m).map((m) => m.id);

  const [battleNow, otherNow] = await Promise.all([
    battle.length ? getPrices(battle).catch(() => null) : Promise.resolve(null),
    pythLatest(otherIds),
  ]);
  const dayT = Math.floor((nowSec - 86_400) / 300) * 300;
  const pricedIds = [...battle.map((a) => FEED_IDS[a]), ...otherIds.filter((id) => otherNow.has(id))];
  const needX = others.filter((s) => {
    const m = meta.get(s);
    return kindOf(s) === "equity" && m !== null && !(m && otherNow.has(m.id));
  });
  const [before, xs] = await Promise.all([
    pythAt(dayT, pricedIds).catch(() => new Map<string, number>()),
    xstockPrices(needX.map(tickerOf)),
  ]);

  return symbols.map((symbol): PythQuote => {
    const ticker = tickerOf(symbol);
    const base = { symbol, ticker, kind: kindOf(symbol) };
    const asset = battleAssetOf(symbol);
    if (asset) {
      const tick = battleNow?.prices[asset];
      return {
        ...base,
        name: asset,
        price: tick?.price ?? null,
        change24hPct: tick ? pct(tick.price, before.get(FEED_IDS[asset])) : null,
        market: "24/7",
        source: tick ? "pyth" : null,
        at: tick?.publishTime ?? null,
      };
    }
    const m = meta.get(symbol);
    const market = marketOf(symbol, m);
    const px = m ? otherNow.get(m.id) : undefined;
    if (m && px) {
      return { ...base, name: m.name, price: px.price, change24hPct: pct(px.price, before.get(m.id)), market, source: "pyth", at: px.at };
    }
    const x = xs.get(ticker);
    if (x) return { ...base, name: m?.name ?? x.name, price: x.price, change24hPct: x.change, market, source: "xstock", at: nowSec };
    return { ...base, name: m?.name ?? ticker, price: null, change24hPct: null, market, source: null, at: null };
  });
}

const quoteCache = new TtlCache<PythQuote>(5_000);
const inflight = new Map<string, Promise<PythQuote[]>>();

function quoteTtl(q: PythQuote): number {
  if (q.price == null) return 30_000;
  if (q.source === "xstock") return 10_000;
  return battleAssetOf(q.symbol) ? 2_000 : 5_000;
}

/**
 * Quotes for Pyth symbols or bare tickers (see canonicalSymbol), deduped, in request order.
 * Invalid symbols are dropped. Cached 2–10s per symbol; concurrent calls share one load.
 */
export async function getPythQuotes(raw: readonly string[]): Promise<PythQuote[]> {
  const want = [...new Set(raw.map(canonicalSymbol).filter((s): s is string => s != null))];
  const got = new Map<string, PythQuote>();
  const miss: string[] = [];
  for (const s of want) {
    const hit = quoteCache.get(s);
    if (hit) got.set(s, hit);
    else miss.push(s);
  }
  if (miss.length) {
    const key = [...miss].sort().join(",");
    let p = inflight.get(key);
    if (!p) {
      p = loadQuotes(miss)
        .then((qs) => {
          for (const q of qs) quoteCache.set(q.symbol, q, quoteTtl(q));
          return qs;
        })
        .finally(() => inflight.delete(key));
      inflight.set(key, p);
    }
    for (const q of await p) got.set(q.symbol, q);
  }
  return want.map((s) => got.get(s)).filter((q): q is PythQuote => q != null);
}

// ---------------------------------------------------------------------------
// History: real Pyth samples on aligned timestamps (shared by every viewer, cached a day)
// ---------------------------------------------------------------------------

const SAMPLING: Record<QuoteRange, { step: number; n: number }> = {
  "1h": { step: 300, n: 13 },
  "24h": { step: 3600, n: 25 },
  "7d": { step: 12 * 3600, n: 15 },
  all: { step: 2 * 86_400, n: 16 },
};

/**
 * [unixSec, price][] over `range`, oldest first, from Pyth only. Empty when the feed is
 * outside our key (equities ride xStock prices, which have no free history).
 */
export async function quoteHistory(symbol: string, range: QuoteRange): Promise<[number, number][]> {
  const m = await feedMeta(symbol);
  if (!m || !isEntitled(m.id)) return [];
  // Battle assets share one call per timestamp, so switching BTC -> SOL costs nothing.
  const ids = battleAssetOf(symbol) ? Object.values(FEED_IDS) : [m.id];
  const { step, n } = SAMPLING[range];
  const last = Math.floor(Date.now() / 1000 / step) * step;
  const times = Array.from({ length: n }, (_, i) => last - (n - 1 - i) * step);
  const got = await mapLimit(times, 4, (t) => pythAt(t, ids).then((r) => r.get(m.id) ?? null, () => null));
  const out: [number, number][] = [];
  times.forEach((t, i) => {
    const v = got[i];
    if (v != null) out.push([t, v]);
  });
  return out;
}
