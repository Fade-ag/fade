import type { SupabaseClient } from "@supabase/supabase-js";
import type { BattleRow, KolStatsRow, PositionRow } from "@/lib/types";
import { isRolling, normalizeBattle, normalizeKolStats, normalizePosition, pot, type FeedFilter } from "./shape";

/**
 * Supabase reads shared by the server helpers (anon server client) and the browser
 * (anon browser client). Every function resolves to empty/null instead of throwing.
 */

const POOL_SCAN = 200;

async function rows<T>(q: PromiseLike<{ data: unknown; error: unknown }>, map: (r: Record<string, unknown>) => T): Promise<T[]> {
  try {
    const { data, error } = await q;
    if (error || !Array.isArray(data)) return [];
    return (data as Record<string, unknown>[]).map(map);
  } catch {
    return [];
  }
}

export async function queryBattle(sb: SupabaseClient, slug: string): Promise<BattleRow | null> {
  try {
    const { data, error } = await sb.from("battles").select("*").eq("slug", slug).maybeSingle();
    if (error || !data) return null;
    return normalizeBattle(data as Record<string, unknown>);
  } catch {
    return null;
  }
}

/**
 * Feed lists. `nowIso` is passed in (not read here) so callers control time access.
 * - hot: KOL / user battles by bet volume in the last hour, then total pot; then the rolling house
 *   markets (1H BLITZ), the ones still taking bets first. The LIVE feed adds Kalshi + video after these.
 * - ending: open battles still taking bets, soonest close first
 * - pot: open battles by total pot
 * - settled: settled or void, newest first
 */
export async function queryBattles(
  sb: SupabaseClient,
  filter: FeedFilter,
  limit: number,
  nowIso: string,
): Promise<BattleRow[]> {
  if (filter === "settled") {
    return rows(
      sb.from("battles").select("*").in("status", ["settled", "void"]).order("expiry_at", { ascending: false }).limit(limit),
      normalizeBattle,
    );
  }
  if (filter === "ending") {
    return rows(
      sb.from("battles").select("*").eq("status", "open").gt("close_at", nowIso).order("close_at", { ascending: true }).limit(limit),
      normalizeBattle,
    );
  }
  const open = await rows(
    sb.from("battles").select("*").eq("status", "open").order("updated_at", { ascending: false }).limit(POOL_SCAN),
    normalizeBattle,
  );
  if (filter === "pot") return open.sort((a, b) => pot(b) - pot(a)).slice(0, limit);

  // hot
  const hourAgo = new Date(Date.parse(nowIso) - 3600_000).toISOString();
  const recent = await rows(
    sb.from("bets").select("battle_slug, amount").gt("created_at", hourAgo).limit(2000),
    (r) => ({ slug: String(r.battle_slug), amount: Number(r.amount) || 0 }),
  );
  const heat = new Map<string, number>();
  for (const b of recent) heat.set(b.slug, (heat.get(b.slug) ?? 0) + b.amount);
  const byHeat = (a: BattleRow, b: BattleRow) => (heat.get(b.slug) ?? 0) - (heat.get(a.slug) ?? 0) || pot(b) - pot(a);
  const nowMs = Date.parse(nowIso);
  const betting = (b: BattleRow) => (Date.parse(b.close_at) > nowMs ? 1 : 0);
  const kol = open.filter((b) => !isRolling(b)).sort(byHeat);
  const rolling = open.filter(isRolling).sort((a, b) => betting(b) - betting(a) || byHeat(a, b));
  return [...kol, ...rolling].slice(0, limit);
}

export async function queryKolStats(sb: SupabaseClient): Promise<KolStatsRow[]> {
  return rows(sb.from("kol_stats").select("*").limit(500), normalizeKolStats);
}

export async function queryKolStat(sb: SupabaseClient, handle: string): Promise<KolStatsRow | null> {
  const list = await rows(sb.from("kol_stats").select("*").eq("handle", handle).limit(1), normalizeKolStats);
  return list[0] ?? null;
}

export async function queryKolBattles(sb: SupabaseClient, handle: string, limit = 60): Promise<BattleRow[]> {
  return rows(
    sb.from("battles").select("*").eq("kol_handle", handle).order("created_at", { ascending: false }).limit(limit),
    normalizeBattle,
  );
}

export interface KolProfile {
  handle: string;
  name: string | null;
  avatar_url: string | null;
  wallet: string | null;
  verified_at: string | null;
}

export async function queryKolProfile(sb: SupabaseClient, handle: string): Promise<KolProfile | null> {
  const list = await rows(sb.from("kols").select("*").eq("handle", handle).limit(1), (r) => r as unknown as KolProfile);
  return list[0] ?? null;
}

export async function queryPosition(sb: SupabaseClient, slug: string, wallet: string): Promise<PositionRow | null> {
  const list = await rows(
    sb.from("positions").select("*").eq("battle_slug", slug).eq("wallet", wallet).limit(1),
    normalizePosition,
  );
  return list[0] ?? null;
}

/** Settled battles where this KOL still has fees waiting. */
export async function queryUnclaimedKolBattles(sb: SupabaseClient, handle: string): Promise<BattleRow[]> {
  return rows(
    sb
      .from("battles")
      .select("*")
      .eq("kol_handle", handle)
      .eq("status", "settled")
      .eq("kol_fee_claimed", false)
      .gt("kol_fee", 0)
      .limit(50),
    normalizeBattle,
  );
}

export async function querySitemap(sb: SupabaseClient): Promise<{ battles: { slug: string; updated_at: string }[]; kols: string[] }> {
  const battles = await rows(
    sb.from("battles").select("slug, updated_at, kol_handle").order("created_at", { ascending: false }).limit(5000),
    (r) => ({ slug: String(r.slug), updated_at: String(r.updated_at ?? ""), kol: r.kol_handle ? String(r.kol_handle) : null }),
  );
  const kols = [...new Set(battles.map((b) => b.kol).filter((h): h is string => !!h))];
  return { battles: battles.map(({ slug, updated_at }) => ({ slug, updated_at })), kols };
}
