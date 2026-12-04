import { connection } from "next/server";
import { supabaseServerRead } from "@/lib/supabase/server";
import { normalizeTag } from "./href";
import type { MarketReel, ReelsResponse } from "./types";

/** Server-side reads of market_reels (anon key, public select). */

export const REEL_COLS =
  "ticker, event_ticker, series_ticker, title, hook, yes_price, no_price, volume, volume_24h, close_time, tags, video_url, embed_url, kalshi_url, active, rank, chart, updated_at";

const FEED_LIMIT = 30;

/**
 * LIVE feed reels in rank order. With a tag: every ranked reel carrying it (bench included);
 * when none does, the regular feed with `matched: false`. Never throws: an outage reads as
 * an empty list and the feed shows battles alone.
 */
export async function listReels(tagRaw?: string | null): Promise<ReelsResponse> {
  await connection(); // reads the clock: request time only
  const tag = normalizeTag(tagRaw);
  const sb = supabaseServerRead();
  if (!sb) return { reels: [], tag, matched: false };
  const open = `close_time.is.null,close_time.gt.${new Date().toISOString()}`;
  if (tag) {
    const { data, error } = await sb.from("market_reels").select(REEL_COLS).not("rank", "is", null).contains("tags", [tag]).or(open).order("rank").limit(FEED_LIMIT);
    if (error) console.warn(`[reels] tag read failed: ${error.message}`);
    if (data?.length) return { reels: data as MarketReel[], tag, matched: true };
  }
  const { data, error } = await sb.from("market_reels").select(REEL_COLS).eq("active", true).or(open).order("rank").limit(FEED_LIMIT);
  if (error) console.warn(`[reels] feed read failed: ${error.message}`);
  return { reels: (data ?? []) as MarketReel[], tag, matched: false };
}

export async function getReelRow(ticker: string): Promise<MarketReel | null> {
  const sb = supabaseServerRead();
  if (!sb) return null;
  const { data } = await sb.from("market_reels").select(REEL_COLS).eq("ticker", ticker).maybeSingle();
  return (data as MarketReel | null) ?? null;
}
