import { RANGES, type Range, type ValuePoint } from "../types";
import { dbFailed, portfolioDb } from "./auth";

/**
 * portfolio_snapshots: one net-worth row per user per >= 5 min, written whenever the
 * portfolio is fetched with complete data. The chart's only history: nothing is backfilled.
 */

export async function writeSnapshot(userId: string, total: number, parts: Record<string, number>): Promise<boolean> {
  const { data, error } = await portfolioDb().rpc("write_portfolio_snapshot", {
    p_user: userId,
    p_total: Math.round(total * 100) / 100,
    p_parts: parts,
    p_min_gap_secs: 300,
  });
  if (error) {
    dbFailed("snapshot write", error); // logged; the portfolio still answers
    return false;
  }
  return data === true;
}

export async function snapshotHistory(userId: string, range: Range): Promise<ValuePoint[]> {
  const secs = RANGES.find((r) => r.id === range)?.secs ?? 86_400;
  // ALL = every snapshot kept (daily rows are kept forever); buckets start at the first one.
  const from = range === "all" ? new Date(0) : new Date(Date.now() - secs * 1000);
  const { data, error } = await portfolioDb().rpc("portfolio_history", {
    p_user: userId,
    p_from: from.toISOString(),
    p_max: 400,
  });
  if (error) throw dbFailed("snapshot history", error);
  const out: ValuePoint[] = [];
  for (const r of (data ?? []) as { ts: string; total_usd: number | string }[]) {
    const t = Date.parse(r.ts) / 1000;
    const v = Number(r.total_usd);
    if (Number.isFinite(t) && Number.isFinite(v)) out.push([t, v]);
  }
  return out;
}
