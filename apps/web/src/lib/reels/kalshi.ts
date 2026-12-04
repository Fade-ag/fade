import type { ChartPoint } from "./types";

/**
 * Kalshi public market data (trade-api v2, no key). Plain fetch: runs in route handlers
 * and in `npx tsx` scripts. Field names checked against the live API on 2026-12-03:
 * prices are `*_dollars` strings ("0.4300"), sizes/volumes `*_fp` strings ("1939.69");
 * the older integer-cent fields (`yes_bid`, `volume`) are read as a fallback.
 */

export const KALSHI_API = "https://api.elections.kalshi.com/trade-api/v2";

type Raw = Record<string, unknown>;
type Params = Record<string, string | number | undefined>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class KalshiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = "KalshiError";
  }
}

// ---------------------------------------------------------------- rate limit

/*
 * Kalshi meters reads in tokens (x-ratelimit-* headers, measured 2026-12-03): a 600-token
 * bucket refilling ~200/s; a list or batch call (/markets, /events, candlesticks) costs 50,
 * a single object 10. Every call here waits on a local bucket kept under that, so a full
 * scan paces itself instead of tripping 429s.
 */
const BUCKET = 500;
const REFILL_PER_MS = 0.18;
let tokens = BUCKET;
let refilledAt = Date.now();
let queue: Promise<void> = Promise.resolve();

const costOf = (path: string) => (/^\/(markets|events|series)$/.test(path) || path === "/markets/candlesticks" ? 50 : 10);

/** Waits its turn (FIFO) until `cost` tokens are free, then spends them. */
function spend(cost: number): Promise<void> {
  const turn = queue.then(async () => {
    for (;;) {
      const now = Date.now();
      tokens = Math.min(BUCKET, tokens + (now - refilledAt) * REFILL_PER_MS);
      refilledAt = now;
      if (tokens >= cost) {
        tokens -= cost;
        return;
      }
      await sleep(Math.ceil((cost - tokens) / REFILL_PER_MS));
    }
  });
  queue = turn;
  return turn;
}

/** GET with a timeout and up to `retries` retries on 429/5xx/network errors (waits out x-ratelimit-reset). */
export async function kalshiGet<T>(path: string, params: Params = {}, opts: { timeoutMs?: number; retries?: number } = {}): Promise<T> {
  const { timeoutMs = 12_000, retries = 3 } = opts;
  const url = new URL(`${KALSHI_API}${path}`);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  for (let attempt = 0; ; attempt++) {
    await spend(costOf(path));
    let status = 0;
    let wait = 400 * 2 ** attempt;
    try {
      const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
      status = res.status;
      if (res.ok) return (await res.json()) as T;
      void res.body?.cancel().catch(() => {});
      if (status !== 429 && status < 500) throw new KalshiError(`kalshi ${path}: HTTP ${status}`, status);
      if (status === 429) {
        tokens = Math.min(tokens, 0);
        const reset = Number(res.headers.get("x-ratelimit-reset") ?? res.headers.get("retry-after"));
        if (reset > 0) wait = Math.min(reset * 1000, 5000);
      }
    } catch (e) {
      if (e instanceof KalshiError) throw e;
      if (attempt >= retries) throw new KalshiError(`kalshi ${path}: ${e instanceof Error ? e.name : "network error"}`, 0);
      await sleep(wait);
      continue;
    }
    if (attempt >= retries) throw new KalshiError(`kalshi ${path}: HTTP ${status}`, status);
    await sleep(wait);
  }
}

/** Run `fn` over `items` with at most `limit` in flight. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

// ---------------------------------------------------------------- parsing

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** A price field in cents: `${f}_dollars` ("0.4300" -> 43) or legacy integer cents `${f}`. */
export function priceCents(m: Raw, f: string): number | null {
  const d = num(m[`${f}_dollars`]);
  if (d != null) return d * 100;
  return num(m[f]);
}

/** A contract count: `${f}_fp` ("1939.69") or legacy integer `${f}`. */
export function contractCount(m: Raw, f: string): number {
  return num(m[`${f}_fp`]) ?? num(m[f]) ?? 0;
}

export interface Quote {
  ticker: string;
  event_ticker: string;
  title: string;
  yes_sub_title: string;
  status: string;
  close_time: string | null;
  /** When the outcome is expected (game end, data release…). */
  expected_at: string | null;
  /** Cents (fractional for sub-cent books). */
  yesBid: number;
  yesAsk: number;
  last: number;
  volume: number;
  volume24h: number;
}

export function toQuote(m: Raw): Quote {
  return {
    ticker: String(m.ticker ?? ""),
    event_ticker: String(m.event_ticker ?? ""),
    title: String(m.title ?? "").trim(),
    yes_sub_title: String(m.yes_sub_title ?? "").trim(),
    status: String(m.status ?? ""),
    close_time: typeof m.close_time === "string" ? m.close_time : null,
    expected_at:
      (typeof m.occurrence_datetime === "string" && m.occurrence_datetime) ||
      (typeof m.expected_expiration_time === "string" && m.expected_expiration_time) ||
      null,
    yesBid: priceCents(m, "yes_bid") ?? 0,
    yesAsk: priceCents(m, "yes_ask") ?? 0,
    last: priceCents(m, "last_price") ?? 0,
    volume: contractCount(m, "volume"),
    volume24h: contractCount(m, "volume_24h"),
  };
}

/** What a YES / NO costs on Kalshi right now (the asks), whole cents. */
export function buyPrices(q: Pick<Quote, "yesBid" | "yesAsk">): { yes: number; no: number } {
  return { yes: Math.round(q.yesAsk), no: Math.round(100 - q.yesBid) };
}

export const mid = (q: Pick<Quote, "yesBid" | "yesAsk">) => (q.yesBid + q.yesAsk) / 2;

/** Open, both sides quoted (a bid and an offer), a sane spread, not about to close. */
export function isTradable(q: Quote, nowMs: number, minCloseMs = 60 * 60_000): boolean {
  if (q.status !== "active" && q.status !== "open") return false;
  if (!(q.yesBid >= 1 && q.yesAsk <= 99 && q.yesAsk > q.yesBid)) return false;
  if (q.yesAsk - q.yesBid > 20) return false;
  const close = q.close_time ? Date.parse(q.close_time) : NaN;
  return !Number.isFinite(close) || close - nowMs > minCloseMs;
}

// ---------------------------------------------------------------- endpoints

/** Live quotes for up to a few hundred tickers (100 per request). Unknown tickers are skipped. */
export async function getQuotes(tickers: string[], opts?: { timeoutMs?: number; retries?: number }): Promise<Quote[]> {
  const uniq = [...new Set(tickers.filter(Boolean))];
  const chunks: string[][] = [];
  for (let i = 0; i < uniq.length; i += 100) chunks.push(uniq.slice(i, i + 100));
  const pages = await mapLimit(chunks, 3, (c) =>
    kalshiGet<{ markets?: Raw[] }>("/markets", { tickers: c.join(","), limit: 1000 }, opts),
  );
  return pages.flatMap((p) => (p.markets ?? []).map(toQuote));
}

export async function getQuote(ticker: string, opts?: { timeoutMs?: number; retries?: number }): Promise<Quote | null> {
  try {
    const r = await kalshiGet<{ market?: Raw }>(`/markets/${encodeURIComponent(ticker)}`, {}, opts);
    return r.market ? toQuote(r.market) : null;
  } catch (e) {
    if (e instanceof KalshiError && e.status === 404) return null;
    throw e;
  }
}

/** Open markets of one series (seed themes). */
export async function getSeriesQuotes(seriesTicker: string): Promise<Quote[]> {
  const out: Quote[] = [];
  let cursor = "";
  for (let page = 0; page < 5; page++) {
    const r = await kalshiGet<{ markets?: Raw[]; cursor?: string }>("/markets", {
      series_ticker: seriesTicker,
      status: "open",
      limit: 1000,
      cursor,
    });
    out.push(...(r.markets ?? []).map(toQuote));
    cursor = r.cursor ?? "";
    if (!cursor || !r.markets?.length) break;
  }
  return out;
}

export interface EventInfo {
  event_ticker: string;
  series_ticker: string;
  title: string;
  sub_title: string;
  category: string;
  /** When the event resolves (Fed meeting, release date), if Kalshi states one. */
  strike_date: string | null;
  /** Its markets' labels (any status): enough to tell whether siblings share a title. */
  markets: { ticker: string; title: string; yes_sub_title: string }[];
}

export interface SeriesInfo {
  ticker: string;
  title: string;
  category: string;
  tags: string[];
  frequency: string;
}

// Events and series barely change: keep them per server instance for a few hours.
const META_TTL = 6 * 3600_000;
const eventCache = new Map<string, { at: number; v: EventInfo | null }>();
const seriesCache = new Map<string, { at: number; v: SeriesInfo | null }>();

function cached<V>(map: Map<string, { at: number; v: V }>, key: string): V | undefined {
  const hit = map.get(key);
  if (hit && Date.now() - hit.at < META_TTL) return hit.v;
  return undefined;
}

export async function getEvent(eventTicker: string): Promise<EventInfo | null> {
  const hit = cached(eventCache, eventTicker);
  if (hit !== undefined) return hit;
  let v: EventInfo | null = null;
  try {
    const r = await kalshiGet<{ event?: Raw }>(`/events/${encodeURIComponent(eventTicker)}`, { with_nested_markets: "true" });
    const e = r.event;
    if (e) {
      v = {
        event_ticker: String(e.event_ticker ?? eventTicker),
        series_ticker: String(e.series_ticker ?? ""),
        title: String(e.title ?? "").trim(),
        sub_title: String(e.sub_title ?? "").trim(),
        category: String(e.category ?? ""),
        strike_date: typeof e.strike_date === "string" ? e.strike_date : null,
        markets: (Array.isArray(e.markets) ? (e.markets as Raw[]) : []).map((m) => ({
          ticker: String(m.ticker ?? ""),
          title: String(m.title ?? "").trim(),
          yes_sub_title: String(m.yes_sub_title ?? "").trim(),
        })),
      };
    }
  } catch (e) {
    if (!(e instanceof KalshiError && e.status === 404)) throw e;
  }
  eventCache.set(eventTicker, { at: Date.now(), v });
  return v;
}

export async function getSeries(seriesTicker: string): Promise<SeriesInfo | null> {
  const hit = cached(seriesCache, seriesTicker);
  if (hit !== undefined) return hit;
  let v: SeriesInfo | null = null;
  try {
    const r = await kalshiGet<{ series?: Raw }>(`/series/${encodeURIComponent(seriesTicker)}`);
    const s = r.series;
    if (s) {
      v = {
        ticker: String(s.ticker ?? seriesTicker),
        title: String(s.title ?? "").trim(),
        category: String(s.category ?? ""),
        tags: Array.isArray(s.tags) ? s.tags.map(String) : [],
        frequency: String(s.frequency ?? ""),
      };
    }
  } catch (e) {
    if (!(e instanceof KalshiError && e.status === 404)) throw e;
  }
  seriesCache.set(seriesTicker, { at: Date.now(), v });
  return v;
}

const CHART_POINTS = 84;

/**
 * YES-price history per ticker from the batch candlesticks endpoint (hourly, last
 * `days`), as [unixSec, cents] mid prices, downsampled to ~84 points.
 */
export async function getCharts(tickers: string[], { days = 7, nowSec = Math.floor(Date.now() / 1000) } = {}): Promise<Map<string, ChartPoint[]>> {
  const out = new Map<string, ChartPoint[]>();
  const uniq = [...new Set(tickers.filter(Boolean))];
  const chunks: string[][] = [];
  for (let i = 0; i < uniq.length; i += 25) chunks.push(uniq.slice(i, i + 25));
  await mapLimit(chunks, 2, async (c) => {
    const r = await kalshiGet<{ markets?: { market_ticker?: string; candlesticks?: Raw[] }[] }>("/markets/candlesticks", {
      market_tickers: c.join(","),
      start_ts: nowSec - days * 86400,
      end_ts: nowSec,
      period_interval: 60,
    });
    for (const m of r.markets ?? []) {
      if (!m.market_ticker) continue;
      const pts: ChartPoint[] = [];
      for (const k of m.candlesticks ?? []) {
        const t = num(k.end_period_ts);
        const bid = priceCents((k.yes_bid as Raw) ?? {}, "close");
        const ask = priceCents((k.yes_ask as Raw) ?? {}, "close");
        const last = priceCents((k.price as Raw) ?? {}, "close");
        const v = bid != null && ask != null && bid > 0 && ask < 100 && ask >= bid ? (bid + ask) / 2 : last;
        if (t != null && v != null && v >= 0 && v <= 100) pts.push([t, Math.round(v * 10) / 10]);
      }
      out.set(m.market_ticker, downsample(pts, CHART_POINTS));
    }
  });
  return out;
}

function downsample(pts: ChartPoint[], max: number): ChartPoint[] {
  if (pts.length <= max) return pts;
  const step = pts.length / max;
  const out: ChartPoint[] = [];
  for (let i = 0; i < max - 1; i++) out.push(pts[Math.floor(i * step)]);
  out.push(pts[pts.length - 1]);
  return out;
}

// ---------------------------------------------------------------- discovery

export interface ScanEvent {
  event_ticker: string;
  series_ticker: string;
  title: string;
  sub_title: string;
  category: string;
  /** Only its open markets that traded in the last 24h. */
  markets: Quote[];
}

export interface ScanStats {
  pages: number;
  events: number;
  markets: number;
  ms: number;
  /** Hit the time budget or an error: `visit` saw only part of the list. */
  partial: boolean;
  error: string | null;
}

/**
 * Pages every open event with its markets (/events leaves out multivariate combos) and
 * calls `visit` for each event with any 24h volume. ~20k events / 170k markets ≈ 100 pages,
 * ~30 s at the rate limit. Stops at `budgetMs` and reports `partial`.
 */
export async function scanOpenEvents(visit: (e: ScanEvent) => void, { budgetMs = 40_000 } = {}): Promise<ScanStats> {
  const t0 = Date.now();
  const stats: ScanStats = { pages: 0, events: 0, markets: 0, ms: 0, partial: false, error: null };
  const done = (error: string | null) => ({ ...stats, ms: Date.now() - t0, partial: error != null, error });
  let cursor = "";
  for (;;) {
    if (Date.now() - t0 > budgetMs) return done("time budget");
    let r: { events?: Raw[]; cursor?: string };
    try {
      r = await kalshiGet("/events", { status: "open", with_nested_markets: "true", limit: 200, cursor }, { timeoutMs: 15_000 });
    } catch (e) {
      return done(e instanceof Error ? e.message : String(e));
    }
    stats.pages++;
    for (const e of r.events ?? []) {
      stats.events++;
      const raw = Array.isArray(e.markets) ? (e.markets as Raw[]) : [];
      stats.markets += raw.length;
      const markets: Quote[] = [];
      for (const m of raw) {
        if ((m.status === "active" || m.status === "open") && contractCount(m, "volume_24h") > 0) markets.push(toQuote(m));
      }
      if (!markets.length) continue;
      visit({
        event_ticker: String(e.event_ticker ?? ""),
        series_ticker: String(e.series_ticker ?? ""),
        title: String(e.title ?? "").trim(),
        sub_title: String(e.sub_title ?? "").trim(),
        category: String(e.category ?? ""),
        markets,
      });
    }
    cursor = r.cursor ?? "";
    if (!cursor || !r.events?.length) return done(null);
  }
}
