import { supabaseAdmin } from "@/lib/supabase/server";
import {
  buildReel,
  groupKey,
  hookNamesOutcome,
  pickMarket,
  quoteFields,
  reelHook,
  reelTags,
  reelTitle,
  siblingsShareTitle,
  type EventLite,
  type ReelRow,
} from "./build";
import { getCharts, getQuotes, getSeries, isTradable, mapLimit, scanOpenEvents, type Quote, type ScanStats } from "./kalshi";
import type { ChartPoint, MarketReel } from "./types";

/** Reels in the LIVE feed (rank 1..20, active). */
export const ACTIVE_COUNT = 20;
/** Ranked rows kept fresh (bench for the tag filter and for promotion). */
const POOL_SIZE = 60;
/** Inside the active 20: sports games, markets per series, markets per lead tag. */
const CAPS = { sports: 6, perSeries: 2, perTag: 3 };
/** Tags that always keep their best market in the pool, so /app?tag=… finds one. */
const ANCHOR_TAGS = ["FED", "RATES", "CPI", "JOBS", "BTC", "ETH", "SOL", "DOGE", "HYPE", "XRP", "NVDA", "TSLA", "AAPL", "AI", "SPX", "NDX", "POLITICS", "OIL", "GOLD"];
/** New picks must stay open 2h+; a pool market is dropped 20 min before it closes. */
const NEW_MIN_CLOSE_MS = 2 * 3600_000;
const KEEP_MIN_CLOSE_MS = 20 * 60_000;
/** pg_net waits 55 s for the route; the scan gets most of that. */
const SCAN_BUDGET_MS = 36_000;
const PRUNE_AFTER_MS = 7 * 86_400_000;

const POOL_COLS = "ticker, event_ticker, series_ticker, title, hook, tags, video_url, embed_url, kalshi_url, rank, active, chart";
type Stored = Pick<
  MarketReel,
  "ticker" | "event_ticker" | "series_ticker" | "title" | "hook" | "tags" | "video_url" | "embed_url" | "kalshi_url" | "rank" | "active" | "chart"
>;

interface Entry {
  q: Quote;
  /** Stored hook, or the rules-based one for a new pick (computed while ranking). */
  hook?: string;
  /** The row already in the pool (its hook, title and tags stay). */
  stored: Stored | null;
  /** New picks only. */
  ev: EventLite | null;
  shareTitle: boolean;
  tags: string[];
  series: string;
}

export interface SyncResult {
  synced: number;
  active: number;
  /** Set on runs that scanned the whole market list. */
  scan: ScanStats | null;
}

/**
 * Every run (pg_cron, 5 min): fresh quotes for the pool, re-rank by 24h volume, write.
 * Discovery runs (top of the hour, a thin pool, or forced) first page every open event
 * and add the most-traded new markets. One reel per event (one per game in sports).
 */
export async function syncReels({ discover = false, nowMs = Date.now() }: { discover?: boolean; nowMs?: number } = {}): Promise<SyncResult> {
  const sb = supabaseAdmin();

  const { data: poolData, error: poolErr } = await sb.from("market_reels").select(POOL_COLS).not("rank", "is", null).order("rank");
  if (poolErr) throw new Error(`market_reels read failed: ${poolErr.message}`);
  const pool = (poolData ?? []) as Stored[];

  // 1. live quotes for the pool; drop what closed, stopped quoting or never traded
  const quotes = new Map((await getQuotes(pool.map((r) => r.ticker))).map((q) => [q.ticker, q]));
  const byGroup = new Map<string, Entry>();
  for (const r of pool) {
    const q = quotes.get(r.ticker);
    if (!q || q.volume <= 0 || !isTradable(q, nowMs, KEEP_MIN_CLOSE_MS)) continue;
    const key = groupKey(r.event_ticker, r.tags.includes("SPORTS"));
    // reelTitle() marks shared titles with " · outcome": such a hook must name the outcome.
    if (!byGroup.has(key)) byGroup.set(key, { q, stored: r, ev: null, shareTitle: r.title.includes(" · "), tags: r.tags, series: r.series_ticker });
  }

  // 2. discovery
  let scan: ScanStats | null = null;
  const discovering = discover || byGroup.size < ACTIVE_COUNT || new Date(nowMs).getUTCMinutes() < 5;
  if (discovering) {
    const found = new Map<string, Entry>();
    scan = await scanOpenEvents(
      (e) => {
        const q = pickMarket(e.markets, nowMs, NEW_MIN_CLOSE_MS);
        if (!q) return;
        const key = groupKey(e.event_ticker, e.category === "Sports");
        const prev = found.get(key);
        if (prev && prev.q.volume24h >= q.volume24h) return;
        const ev: EventLite = { event_ticker: e.event_ticker, series_ticker: e.series_ticker, title: e.title, sub_title: e.sub_title, category: e.category };
        const shareTitle = siblingsShareTitle(e.markets, q);
        found.set(key, { q, stored: null, ev, shareTitle, tags: [], series: e.series_ticker });
      },
      { budgetMs: SCAN_BUDGET_MS },
    );
    // A group already in the pool keeps its market (stable hooks), even if a sibling now trades more.
    for (const [key, c] of found) {
      if (byGroup.has(key)) continue;
      c.tags = reelTags(c.q, c.ev!);
      byGroup.set(key, c);
    }
  }

  // 3. rank: 24h volume with caps on the active 20, then anchors for tags the pool lacks
  const sorted = [...byGroup.values()].sort((a, b) => b.q.volume24h - a.q.volume24h);
  const ranked = rankWithCaps(sorted);
  const inPool = new Set(ranked);
  const covered = new Set(ranked.flatMap((e) => e.tags));
  for (const tag of ANCHOR_TAGS) {
    if (covered.has(tag)) continue;
    const a = sorted.find((e) => !inPool.has(e) && e.tags.includes(tag) && !ranked.some((r) => hookOf(r) === hookOf(e)));
    if (!a) continue;
    ranked.push(a);
    inPool.add(a);
    a.tags.forEach((t) => covered.add(t));
  }

  // 4. new rows: Kalshi's series tags sharpen ours; a hook written earlier (seed) survives
  const fresh = ranked.filter((e) => !e.stored);
  const seriesTickers = [...new Set(fresh.map((e) => e.series))];
  const series = new Map(
    await mapLimit(seriesTickers, 4, async (s) => [s, await getSeries(s).catch(() => null)] as const),
  );
  for (const e of fresh) {
    const s = series.get(e.series);
    if (s) e.tags = reelTags(e.q, e.ev!, s);
  }
  const before = new Map<string, Pick<MarketReel, "hook" | "video_url" | "embed_url">>();
  if (fresh.length) {
    const { data, error } = await sb.from("market_reels").select("ticker, hook, video_url, embed_url").in("ticker", fresh.map((e) => e.q.ticker));
    if (error) throw new Error(`market_reels read failed: ${error.message}`);
    for (const r of (data ?? []) as (Pick<MarketReel, "ticker" | "hook" | "video_url" | "embed_url">)[]) before.set(r.ticker, r);
  }

  // 5. charts: the whole pool on discovery runs (hourly candles), otherwise only rows without one
  const needChart = ranked.filter((e) => discovering || !e.stored?.chart?.length).map((e) => e.q.ticker);
  let charts = new Map<string, ChartPoint[]>();
  if (needChart.length) {
    try {
      charts = await getCharts(needChart);
    } catch (e) {
      console.warn(`[reels/sync] charts skipped: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 6. write the pool, retire the rest
  const rows: ReelRow[] = ranked.map((e, i) => {
    const rank = i + 1;
    const active = rank <= ACTIVE_COUNT;
    const got = charts.get(e.q.ticker);
    const chart = got?.length ? got : (e.stored?.chart ?? null);
    if (e.stored) {
      const s = e.stored;
      return {
        ticker: s.ticker,
        event_ticker: s.event_ticker,
        series_ticker: s.series_ticker,
        title: s.title,
        hook: s.hook,
        ...quoteFields(e.q),
        tags: s.tags,
        video_url: s.video_url,
        embed_url: s.embed_url,
        kalshi_url: s.kalshi_url,
        active,
        rank,
        chart,
      };
    }
    const old = before.get(e.q.ticker);
    return buildReel(e.q, e.ev!, {
      title: reelTitle(e.q, e.ev!, e.shareTitle),
      hook: old?.hook || hookOf(e),
      tags: e.tags,
      rank,
      active,
      chart,
      video_url: old?.video_url,
      embed_url: old?.embed_url,
    });
  });

  const stamp = new Date().toISOString();
  if (rows.length) {
    const { error } = await sb.from("market_reels").upsert(rows.map((r) => ({ ...r, updated_at: stamp })), { onConflict: "ticker" });
    if (error) throw new Error(`market_reels upsert failed: ${error.message}`);
  }
  const keep = new Set(rows.map((r) => r.ticker));
  const { data: listed, error: listErr } = await sb.from("market_reels").select("ticker").or("active.eq.true,rank.not.is.null");
  if (listErr) throw new Error(`market_reels read failed: ${listErr.message}`);
  const retire = ((listed ?? []) as { ticker: string }[]).map((r) => r.ticker).filter((t) => !keep.has(t));
  if (retire.length) {
    const { error } = await sb.from("market_reels").update({ active: false, rank: null }).in("ticker", retire);
    if (error) throw new Error(`market_reels retire failed: ${error.message}`);
  }
  if (discovering) {
    const cutoff = new Date(nowMs - PRUNE_AFTER_MS).toISOString();
    const { error } = await sb.from("market_reels").delete().is("rank", null).lt("updated_at", cutoff);
    if (error) console.warn(`[reels/sync] prune failed: ${error.message}`);
  }

  return { synced: rows.length, active: rows.filter((r) => r.active).length, scan };
}

const hookOf = (e: Entry) => (e.hook ??= e.stored ? e.stored.hook : reelHook(e.q, e.ev!));

/**
 * Greedy by volume: the first 20 obey CAPS (a capped market drops to the bench), then the
 * rest in order. Two markets that read the same (one question in two series) keep the busier one.
 */
function rankWithCaps(sorted: Entry[]): Entry[] {
  const top: Entry[] = [];
  const bench: Entry[] = [];
  const perSeries = new Map<string, number>();
  const perTag = new Map<string, number>();
  const hooks = new Set<string>();
  let sports = 0;
  for (const e of sorted) {
    if (top.length + bench.length >= POOL_SIZE) break;
    const hook = hookOf(e);
    // "DUNE ROTTEN TOMATOES SCORE?" on one of ten thresholds says nothing: skip it.
    if (hooks.has(hook) || (e.shareTitle && !hookNamesOutcome(hook, e.q.yes_sub_title))) continue;
    hooks.add(hook);
    if (top.length < ACTIVE_COUNT) {
      const isSports = e.tags.includes("SPORTS");
      const lead = e.tags.find((t) => t !== "SPORTS") ?? null;
      const fits =
        (!isSports || sports < CAPS.sports) &&
        (perSeries.get(e.series) ?? 0) < CAPS.perSeries &&
        (!lead || (perTag.get(lead) ?? 0) < CAPS.perTag);
      if (fits) {
        top.push(e);
        if (isSports) sports++;
        perSeries.set(e.series, (perSeries.get(e.series) ?? 0) + 1);
        if (lead) perTag.set(lead, (perTag.get(lead) ?? 0) + 1);
        continue;
      }
    }
    bench.push(e);
  }
  return [...top, ...bench];
}
