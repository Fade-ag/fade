import { connection } from "next/server";
import { cache } from "react";
import { supabaseServerRead } from "@/lib/supabase/server";
import { queryBettorStats } from "@/lib/live/stats";
import type { BettorStatsRow } from "@/lib/live/types";
import type { BattleRow, KolStatsRow } from "@/lib/types";
import {
  queryBattle,
  queryBattles,
  queryKolBattles,
  queryKolProfile,
  queryKolStat,
  queryKolStats,
  querySitemap,
  type KolProfile,
} from "./queries";
import type { FeedFilter } from "./shape";

/**
 * Server data helpers for pages (anon client, RLS on). Server-only: never import from a
 * "use client" file. Missing env or a failed query resolves to empty, never a crash.
 */

/** One battle by slug (deduped per request, shared by generateMetadata and the page). */
export const getBattle = cache(async (slug: string): Promise<BattleRow | null> => {
  const sb = supabaseServerRead();
  if (!sb || !slug) return null;
  return queryBattle(sb, slug);
});

export async function listBattles(filter: FeedFilter, limit = 30): Promise<BattleRow[]> {
  const sb = supabaseServerRead();
  if (!sb) return [];
  await connection(); // "now" is request-time data
  return queryBattles(sb, filter, limit, new Date().toISOString());
}

export async function getKolStats(): Promise<KolStatsRow[]> {
  const sb = supabaseServerRead();
  if (!sb) return [];
  return queryKolStats(sb);
}

/** Degen rankings (`bettor_stats` view, live agent's query). */
export async function getBettorStats(): Promise<BettorStatsRow[]> {
  return queryBettorStats(supabaseServerRead(), { sort: "pnl", limit: 100 });
}

export interface KolPage {
  handle: string;
  stats: KolStatsRow | null;
  profile: KolProfile | null;
  battles: BattleRow[];
}

/** KOL record + battles. null when the handle has never been called on FADE. */
export const getKol = cache(async (rawHandle: string): Promise<KolPage | null> => {
  const sb = supabaseServerRead();
  const handle = rawHandle.replace(/^@/, "").toLowerCase();
  if (!sb || !handle) return null;
  const [stats, profile, battles] = await Promise.all([
    queryKolStat(sb, handle),
    queryKolProfile(sb, handle),
    queryKolBattles(sb, handle),
  ]);
  if (!stats && !profile && battles.length === 0) return null;
  return { handle, stats, profile, battles };
});

export async function getSitemapData() {
  const sb = supabaseServerRead();
  if (!sb) return { battles: [], kols: [] };
  return querySitemap(sb);
}
