/**
 * GET /api/videos data: active clips ranked, each Kalshi pair joined with its stored market,
 * plus the LIVE NEWS descriptor. Cached 60 s (the stream health check: 15 min).
 */

import { cacheLife } from "next/cache";
import { getPythQuotes } from "@/lib/quotes/server";
import { supabaseServerRead } from "@/lib/supabase/server";
import { LIVE_SOURCES, YT_HOST } from "./channels";
import { oembed } from "./feeds";
import { battleAssetOfSymbol } from "./pair";
import type { LiveStream, VideoMarket, VideoReelRow, VideosResponse } from "./types";

const KEEP_MS = 72 * 3600_000;
const MAX_VIDEOS = 24;
const MAX_PER_PAIR = 4;
/** Ranking: pairing weight minus age (a quarter point per hour). */
const AGE_PER_POINT_H = 4;

const MARKET_COLS = "ticker, title, hook, yes_price, no_price, volume_24h, close_time, kalshi_url, tags";
/** Finance first in the LIVE NEWS bar (no sports there). */
const BAR_TAGS = ["FED", "RATES", "CPI", "JOBS", "BTC", "ETH", "SOL", "NVDA", "TSLA", "AAPL", "SPX", "NDX", "AI", "OIL", "GOLD"];
const BAR_SYMBOLS = ["Crypto.BTC/USD", "Crypto.ETH/USD", "Crypto.SOL/USD", "Equity.US.NVDA/USD", "Equity.US.SPY/USD"];

function missingTable(code: string | undefined): boolean {
  return code === "PGRST205" || code === "42P01";
}

/**
 * Highest rank first, at most 4 clips per paired market or ticker, and no two neighbours on the
 * same pair or channel when another clip within the next 6 can sit between.
 */
function arrange(rows: VideoReelRow[], nowMs: number): VideoReelRow[] {
  const perPair = new Map<string, number>();
  const ranked = rows
    .map((r) => ({ r, v: r.score - (nowMs - Date.parse(r.published_at)) / 3_600_000 / AGE_PER_POINT_H }))
    .sort((a, b) => b.v - a.v)
    .map((x) => x.r)
    .filter((r) => {
      const n = (perPair.get(r.pair_ref) ?? 0) + 1;
      perPair.set(r.pair_ref, n);
      return n <= MAX_PER_PAIR;
    });
  const out: VideoReelRow[] = [];
  while (ranked.length) {
    const prev = out[out.length - 1];
    let i = prev ? ranked.findIndex((r) => r.pair_ref !== prev.pair_ref && r.channel_id !== prev.channel_id) : 0;
    if (i < 0 || i > 6) i = 0;
    out.push(ranked.splice(i, 1)[0]!);
  }
  return out;
}

/** The pinned stream ids through oEmbed (at most every 15 min): which can't embed any more, and titles. */
async function liveHealth(): Promise<{ blocked: string[]; titles: Record<string, string>; at: string }> {
  "use cache";
  cacheLife({ stale: 300, revalidate: 900, expire: 3600 });
  const ids = [...new Set(LIVE_SOURCES.map((s) => s.videoId).filter((id): id is string => id != null))];
  const checks = await Promise.all(ids.map((id) => oembed(id, "clip")));
  const titles: Record<string, string> = {};
  ids.forEach((id, i) => {
    const t = checks[i]!.title;
    if (t) titles[id] = t;
  });
  return { blocked: ids.filter((_, i) => checks[i]!.check === "blocked"), titles, at: new Date().toISOString() };
}

export async function getVideoFeed(): Promise<VideosResponse> {
  "use cache";
  cacheLife({ stale: 30, revalidate: 60, expire: 600 });
  const nowMs = Date.now();
  const db = supabaseServerRead();

  let videos: VideoReelRow[] = [];
  const barMarkets: VideoMarket[] = [];
  const battles: Record<string, string> = {};
  if (db) {
    const [vids, pool, open] = await Promise.all([
      db
        .from("video_reels")
        .select("*")
        .eq("active", true)
        .gte("published_at", new Date(nowMs - KEEP_MS).toISOString())
        .order("published_at", { ascending: false })
        .limit(120),
      db
        .from("market_reels")
        .select(MARKET_COLS)
        .not("rank", "is", null)
        .order("volume_24h", { ascending: false })
        .limit(300),
      db.from("battles").select("slug, asset").eq("status", "open").order("created_at", { ascending: false }).limit(50),
    ]);
    for (const b of (open.data ?? []) as { slug: string; asset: string }[]) battles[b.asset] ??= b.slug;
    if (vids.error && !missingTable(vids.error.code)) throw new Error(`video_reels: ${vids.error.message}`);
    const markets = new Map<string, VideoMarket>();
    if (!pool.error) for (const m of pool.data as VideoMarket[]) markets.set(m.ticker, { ...m, tags: m.tags ?? [] });

    // A Kalshi pair whose market left the pool is skipped (the next sync re-pairs it).
    const rows = ((vids.data ?? []) as VideoReelRow[])
      .map((r): VideoReelRow => {
        if (r.pair_kind === "kalshi") return { ...r, market: markets.get(r.pair_ref) ?? null };
        const asset = battleAssetOfSymbol(r.pair_ref);
        return { ...r, battle_slug: asset ? (battles[asset] ?? null) : null };
      })
      .filter((r) => r.pair_kind !== "kalshi" || r.market);
    videos = arrange(rows, nowMs).slice(0, MAX_VIDEOS);

    // Bar: the most traded finance markets still open 2h+, one per lead tag.
    const seen = new Set<string>();
    for (const m of markets.values()) {
      if (barMarkets.length >= 3) break;
      const lead = m.tags.find((t) => BAR_TAGS.includes(t));
      if (!lead || seen.has(lead)) continue;
      if (m.close_time && Date.parse(m.close_time) < nowMs + 2 * 3600_000) continue;
      seen.add(lead);
      barMarkets.push(m);
    }
  }

  let symbols: string[] = [];
  try {
    symbols = (await getPythQuotes(BAR_SYMBOLS)).filter((q) => q.price != null).map((q) => q.symbol);
  } catch {
    symbols = [];
  }
  const health = await liveHealth();
  const blocked = new Set(health.blocked);
  const live: LiveStream = {
    host: YT_HOST,
    sources: LIVE_SOURCES.filter((s) => !s.videoId || !blocked.has(s.videoId)).map((s) => ({
      ...s,
      title: s.videoId ? (health.titles[s.videoId] ?? null) : null,
    })),
    markets: barMarkets,
    symbols,
    battles,
    checkedAt: health.at,
  };
  return { videos, live };
}
