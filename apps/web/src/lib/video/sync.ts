/**
 * One sync pass (pg_cron, every 15 min): the allowlisted channels' Shorts feeds -> tags ->
 * pair -> oEmbed check for new clips -> video_reels. At most 12 requests to YouTube per pass
 * (7 feeds + 5 oEmbed); clips past the oEmbed budget wait for the next pass.
 */

import { getPythQuotes } from "@/lib/quotes/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { SHORTS_CHANNELS } from "./channels";
import { checkEmbeddable, fetchShorts, type FeedEntry } from "./feeds";
import { clipTags, pairFor, subjectWords, symbolsForTags, type PoolMarket } from "./pair";
import type { VideoReelRow } from "./types";

/** Clips stay in the feed for 72h; rows are deleted after 7 days. */
const KEEP_MS = 72 * 3600_000;
const PRUNE_MS = 7 * 86_400_000;
/** Kalshi markets closing within 2h aren't paired. */
const MIN_CLOSE_MS = 2 * 3600_000;
const OEMBED_BUDGET = 5;

type DB = ReturnType<typeof supabaseAdmin>;
type Row = Omit<VideoReelRow, "market">;

export interface VideoSyncResult {
  /** Feeds read / failed (channel: reason). */
  feeds: number;
  feedErrors: string[];
  /** Clips in the 72h window across the feeds. */
  entries: number;
  /** Paired: added (embeddable) / blocked (not embeddable) / waiting for an oEmbed slot. */
  added: number;
  blocked: number;
  pending: number;
  /** New clips with no Kalshi market and no priced ticker (dropped). */
  unpaired: number;
  /** Known clips re-paired / dropped (pair gone) / out of the 72h window / deleted (7 days). */
  updated: number;
  dropped: number;
  expired: number;
  pruned: number;
  /** false = market_reels isn't there yet: tickers only. */
  kalshi: boolean;
}

async function loadPool(db: DB, nowMs: number): Promise<{ markets: PoolMarket[] | null; ok: boolean }> {
  const { data, error } = await db
    .from("market_reels")
    .select("ticker, tags, volume_24h, close_time, title, hook")
    .not("rank", "is", null)
    .order("volume_24h", { ascending: false })
    .limit(300);
  if (error) {
    if (error.code === "PGRST205" || error.code === "42P01") return { markets: null, ok: true };
    console.warn(`[video/sync] market_reels: ${error.message}`);
    return { markets: null, ok: false };
  }
  const minClose = nowMs + MIN_CLOSE_MS;
  type PoolRow = { ticker: string; tags: string[] | null; volume_24h: number | string | null; close_time: string | null; title: string | null; hook: string | null };
  const markets = (data as PoolRow[])
    .filter((m) => !m.close_time || Date.parse(m.close_time) > minClose)
    .map((m) => ({
      ticker: m.ticker,
      tags: m.tags ?? [],
      volume_24h: Number(m.volume_24h) || 0,
      words: subjectWords(`${m.title ?? ""} ${m.hook ?? ""}`),
    }));
  return { markets, ok: true };
}

function same(a: Row, b: Row): boolean {
  return (
    a.tags.join() === b.tags.join() &&
    a.pair_kind === b.pair_kind &&
    a.pair_ref === b.pair_ref &&
    a.score === b.score &&
    a.title === b.title &&
    a.channel_title === b.channel_title &&
    a.active === b.active
  );
}

export async function syncVideos({ nowMs = Date.now() }: { nowMs?: number } = {}): Promise<VideoSyncResult> {
  const db = supabaseAdmin();
  const since = nowMs - KEEP_MS;
  const nowIso = new Date(nowMs).toISOString();

  const [feeds, existingRes, pool, battlesRes] = await Promise.all([
    Promise.allSettled(SHORTS_CHANNELS.map((c) => fetchShorts(c))),
    db.from("video_reels").select("*"),
    loadPool(db, nowMs),
    db.from("battles").select("asset").eq("status", "open"),
  ]);
  if (existingRes.error) throw new Error(`video_reels: ${existingRes.error.message}`);
  const existing = new Map((existingRes.data as Row[]).map((r) => [r.video_id, r]));
  const liveAssets = new Set(((battlesRes.data ?? []) as { asset: string }[]).map((b) => b.asset));

  // Clips in the window, deduped, tagged.
  const feedErrors: string[] = [];
  const entries = new Map<string, FeedEntry & { tags: string[] }>();
  feeds.forEach((r, i) => {
    const ch = SHORTS_CHANNELS[i]!;
    if (r.status === "rejected") {
      feedErrors.push(`${ch.title}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`.slice(0, 160));
      return;
    }
    for (const e of r.value) {
      const t = Date.parse(e.publishedAt);
      if (t < since || t > nowMs + 3600_000 || entries.has(e.videoId)) continue;
      entries.set(e.videoId, { ...e, tags: clipTags(e.title, e.lead, ch.category) });
    }
  });

  // Price every symbol a tag could pair with, in one call.
  const tagSet = new Set<string>();
  for (const e of entries.values()) e.tags.forEach((t) => tagSet.add(t));
  for (const r of existing.values()) if (r.active) r.tags.forEach((t) => tagSet.add(t));
  const symbols = symbolsForTags(tagSet);
  let quotesOk = true;
  const priced = new Set<string>();
  if (symbols.length) {
    try {
      for (const q of await getPythQuotes(symbols)) if (q.price != null) priced.add(q.symbol);
    } catch (e) {
      quotesOk = false;
      console.warn(`[video/sync] quotes: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const pairingOk = pool.ok && quotesOk;

  const res: VideoSyncResult = {
    feeds: feeds.length - feedErrors.length,
    feedErrors,
    entries: entries.size,
    added: 0,
    blocked: 0,
    pending: 0,
    unpaired: 0,
    updated: 0,
    dropped: 0,
    expired: 0,
    pruned: 0,
    kalshi: pool.markets != null,
  };
  const upserts: Row[] = [];
  const deletes: string[] = [];

  // Known clips: prune, expire, re-pair (a market can leave the pool; prices can go missing).
  for (const r of existing.values()) {
    const t = Date.parse(r.published_at);
    if (t < nowMs - PRUNE_MS) {
      deletes.push(r.video_id);
      res.pruned++;
      continue;
    }
    if (t < since) {
      if (r.active) {
        upserts.push({ ...r, active: false });
        res.expired++;
      }
      continue;
    }
    // Inactive inside the window = oEmbed said not embeddable: stays out.
    if (!r.active || !pairingOk) continue;
    // Still in its channel's feed: title and tags follow the latest text.
    const seen = entries.get(r.video_id);
    const tags = seen?.tags ?? r.tags;
    // A ticker pair keeps counting as priced: xStock prices drop out for a minute at a time.
    const pricedHere = { has: (s: string) => priced.has(s) || (r.pair_kind === "ticker" && r.pair_ref === s) };
    const pair = pairFor(tags, seen?.title ?? r.title, pool.markets, pricedHere, liveAssets);
    if (!pair) {
      deletes.push(r.video_id);
      res.dropped++;
      continue;
    }
    const next: Row = {
      ...r,
      tags,
      pair_kind: pair.kind,
      pair_ref: pair.ref,
      score: pair.score,
      ...(seen && { title: seen.title, channel_title: seen.channelTitle }),
    };
    if (!same(r, next)) {
      upserts.push(next);
      res.updated++;
    }
  }

  // New clips, newest first: pair, then one oEmbed check each (budgeted).
  if (pool.ok) {
    const fresh = [...entries.values()]
      .filter((e) => !existing.has(e.videoId))
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    const toCheck: { e: (typeof fresh)[number]; pair: NonNullable<ReturnType<typeof pairFor>> }[] = [];
    for (const e of fresh) {
      const pair = pairFor(e.tags, e.title, pool.markets, priced, liveAssets);
      if (!pair) res.unpaired++;
      else if (toCheck.length < OEMBED_BUDGET) toCheck.push({ e, pair });
      else res.pending++;
    }
    const checks = await Promise.all(toCheck.map(({ e }) => checkEmbeddable(e.videoId, e.kind)));
    toCheck.forEach(({ e, pair }, i) => {
      const check = checks[i];
      if (check === "unknown") {
        res.pending++;
        return;
      }
      upserts.push({
        video_id: e.videoId,
        channel_id: e.channelId,
        channel_title: e.channelTitle,
        title: e.title,
        published_at: e.publishedAt,
        kind: e.kind,
        thumb_url: e.thumbUrl,
        tags: e.tags,
        pair_kind: pair.kind,
        pair_ref: pair.ref,
        score: pair.score,
        active: check === "ok",
        checked_at: nowIso,
      });
      if (check === "ok") res.added++;
      else res.blocked++;
    });
  }

  if (upserts.length) {
    const { error } = await db.from("video_reels").upsert(upserts, { onConflict: "video_id" });
    if (error) throw new Error(`video_reels upsert: ${error.message}`);
  }
  if (deletes.length) {
    const { error } = await db.from("video_reels").delete().in("video_id", deletes);
    if (error) throw new Error(`video_reels delete: ${error.message}`);
  }
  return res;
}
