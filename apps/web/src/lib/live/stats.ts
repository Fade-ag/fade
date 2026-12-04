import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeBettorStats } from "./shape";
import type { BettorStatsRow } from "./types";

/**
 * Bettor rankings from the `bettor_stats` view. Works with any anon client
 * (supabaseServerRead() in pages, supabaseBrowser() in the client). Never throws:
 * missing env, a missing view or a failed query resolve to empty.
 */

export type BettorSort = "pnl" | "wins" | "volume" | "streak";

export async function queryBettorStats(
  sb: SupabaseClient | null,
  opts: { sort?: BettorSort; limit?: number } = {},
): Promise<BettorStatsRow[]> {
  if (!sb) return [];
  const sort = opts.sort ?? "pnl";
  try {
    const { data, error } = await sb
      .from("bettor_stats")
      .select("wallet, handle, bets, wins, pnl, volume, streak")
      .order(sort, { ascending: false })
      .order("volume", { ascending: false })
      .limit(Math.min(Math.max(opts.limit ?? 100, 1), 500));
    if (error || !Array.isArray(data)) return [];
    return (data as Record<string, unknown>[]).map(normalizeBettorStats);
  } catch {
    return [];
  }
}

/** One wallet's row (null when it has never bet). */
export async function queryBettorStat(sb: SupabaseClient | null, wallet: string): Promise<BettorStatsRow | null> {
  if (!sb || !wallet) return null;
  try {
    const { data, error } = await sb
      .from("bettor_stats")
      .select("wallet, handle, bets, wins, pnl, volume, streak")
      .eq("wallet", wallet)
      .maybeSingle();
    if (error || !data) return null;
    return normalizeBettorStats(data as Record<string, unknown>);
  } catch {
    return null;
  }
}
