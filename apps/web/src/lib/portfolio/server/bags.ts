import { normalizeBattle, pot } from "@/lib/data/shape";
import { liveHref, normalizeTag } from "@/lib/reels/href";
import { describeError } from "@/lib/server/http";
import { supabaseServerRead } from "@/lib/supabase/server";
import type { BattleRow } from "@/lib/types";
import { isBattleAsset } from "../tags";
import type { BagItem, ReelLite } from "../types";
import { isMissingTable } from "./auth";
import { TtlCache } from "./cache";

/**
 * LIVE ACTION FOR YOUR BAGS: open battles on the user's assets + Kalshi reels tagged with
 * them (market_reels, read only; a missing or empty table just means no reels), in the order
 * of the tags (biggest bag first). A battle asset with nothing live gets a CALL card.
 */

const TTL_MS = 15_000;
const MAX_TAGS = 12;
const PER_TAG = 3;
const cache = new TtlCache<BagItem[]>(500);

const REEL_COLS = "ticker,title,hook,yes_price,no_price,volume_24h,close_time,kalshi_url,tags";

export function normalizeTags(raw: readonly string[]): string[] {
  return [...new Set(raw.map((t) => normalizeTag(t)).filter((t): t is string => t != null))].slice(0, MAX_TAGS);
}

async function openBattles(assets: string[]): Promise<BattleRow[]> {
  const sb = supabaseServerRead();
  if (!sb || !assets.length) return [];
  const { data, error } = await sb
    .from("battles")
    .select("*")
    .eq("status", "open")
    .in("asset", assets)
    .gt("close_at", new Date().toISOString())
    .order("close_at", { ascending: true })
    .limit(40);
  if (error) {
    console.warn(`[portfolio] bags battles: ${describeError(error.message)}`);
    return [];
  }
  return ((data ?? []) as Record<string, unknown>[]).map(normalizeBattle);
}

async function taggedReels(tags: string[]): Promise<ReelLite[]> {
  const sb = supabaseServerRead();
  if (!sb || !tags.length) return [];
  const { data, error } = await sb
    .from("market_reels")
    .select(REEL_COLS)
    .eq("active", true)
    .overlaps("tags", tags)
    .order("rank", { ascending: true, nullsFirst: false })
    .limit(40);
  if (error) {
    if (!isMissingTable(error)) console.warn(`[portfolio] bags reels: ${describeError(error.message)}`);
    return [];
  }
  return (data ?? []) as ReelLite[];
}

async function load(tags: string[], limit: number): Promise<BagItem[]> {
  const [battles, reels] = await Promise.all([openBattles(tags.filter(isBattleAsset)), taggedReels(tags)]);
  const out: BagItem[] = [];
  const seenReels = new Set<string>();
  for (const tag of tags) {
    const bs = battles
      .filter((b) => b.asset === tag)
      .sort((a, b) => pot(b) - pot(a))
      .slice(0, PER_TAG);
    for (const battle of bs) out.push({ kind: "battle", tag, href: `/b/${battle.slug}`, battle });
    const rs = reels.filter((r) => !seenReels.has(r.ticker) && (r.tags ?? []).includes(tag)).slice(0, PER_TAG);
    for (const reel of rs) {
      seenReels.add(reel.ticker);
      out.push({ kind: "reel", tag, href: liveHref(tag), reel });
    }
    if (!bs.length && isBattleAsset(tag)) out.push({ kind: "call", tag, href: liveHref(tag) });
  }
  return out.slice(0, limit);
}

export async function bagsFor(raw: readonly string[], limit = 12): Promise<BagItem[]> {
  const tags = normalizeTags(raw);
  if (!tags.length) return [];
  return cache.load(`${tags.join(",")}:${limit}`, TTL_MS, () => load(tags, limit));
}
