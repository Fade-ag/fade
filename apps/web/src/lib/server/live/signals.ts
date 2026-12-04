import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeBattle } from "@/lib/data/shape";
import type { ReadSignals } from "@/lib/live/types";
import { HttpError } from "@/lib/server/errors";
import { getPrice } from "@/lib/server/prices";
import type { Asset, BattleRow, SideName } from "@/lib/types";

/**
 * The read's deterministic half: battle facts, signals, the rules-only verdict (SIGNAL) and the
 * small facts object Claude sees. Orchestration and caching live in ./read.ts.
 */

const MIN = 60_000;

export type Lean = SideName | null;

export interface Facts {
  battle: BattleRow;
  now: number;
  final: boolean;
  price: number | null;
  signals: ReadSignals;
  kolSettled: number;
}

export interface Verdict {
  verdict: string;
  tags: string[];
  lean: Lean;
}

// ---------------------------------------------------------------------------
// facts + signals
// ---------------------------------------------------------------------------

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const round = (n: number | null, d = 2) => (n == null ? null : Math.round(n * 10 ** d) / 10 ** d);

export async function loadBattle(sb: SupabaseClient, slug: string): Promise<BattleRow> {
  const { data, error } = await sb.from("battles").select("*").eq("slug", slug).maybeSingle();
  if (error) throw new Error(`battle query failed: ${error.message}`);
  if (!data) throw new HttpError(404, "battle not found");
  return normalizeBattle(data as Record<string, unknown>);
}

/** Stored tick nearest `atMs` within ±10 min (prefers the last one at or before it). */
async function priceAt(sb: SupabaseClient, asset: Asset, atMs: number): Promise<number | null> {
  const iso = (ms: number) => new Date(ms).toISOString();
  const win = 10 * MIN;
  const before = await sb
    .from("price_ticks")
    .select("price")
    .eq("asset", asset)
    .gte("ts", iso(atMs - win))
    .lte("ts", iso(atMs))
    .order("ts", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (before.data) return num((before.data as { price: unknown }).price);
  const later = await sb
    .from("price_ticks")
    .select("price")
    .eq("asset", asset)
    .gt("ts", iso(atMs))
    .lte("ts", iso(atMs + win))
    .order("ts", { ascending: true })
    .limit(1)
    .maybeSingle();
  return later.data ? num((later.data as { price: unknown }).price) : null;
}

async function kolRecord(sb: SupabaseClient, handle: string | null) {
  if (!handle) return { rate: null, settled: 0 };
  const { data } = await sb.from("kol_stats").select("win_rate, settled").eq("handle", handle).maybeSingle();
  const row = data as { win_rate: unknown; settled: unknown } | null;
  const settled = num(row?.settled) ?? 0;
  const rate = num(row?.win_rate);
  return { rate: settled > 0 && rate != null ? (rate > 1 ? rate / 100 : rate) : null, settled };
}

export async function computeFacts(sb: SupabaseClient, battle: BattleRow, now: number): Promise<Facts> {
  const final = battle.status !== "open";
  const expiry = Date.parse(battle.expiry_at);
  const ref = final ? Math.min(now, expiry) : now;
  const [live, past, kol] = await Promise.all([
    final ? Promise.resolve(null) : getPrice(battle.asset),
    priceAt(sb, battle.asset, ref - 60 * MIN),
    kolRecord(sb, battle.kol_handle),
  ]);
  const price = final ? battle.settle_price : (live?.price ?? null);
  const pot = battle.ride_pool + battle.fade_pool;
  return {
    battle,
    now,
    final,
    price,
    kolSettled: kol.settled,
    signals: {
      distancePct: price && battle.target_price ? round((battle.target_price / price - 1) * 100, 3) : null,
      momentum1hPct: price && past ? round((price / past - 1) * 100, 3) : null,
      rideOdds: pot > 0 ? round(battle.ride_pool / pot, 4) : null,
      kolHitRate: kol.rate == null ? null : round(kol.rate, 4),
      secsLeft: final ? 0 : Math.max(0, Math.floor((expiry - now) / 1000)),
    },
  };
}

/** Did the battle change enough since `prev` that an older Claude read may no longer hold? */
export function moved(prev: ReadSignals | null, next: ReadSignals): boolean {
  if (!prev) return true;
  const far = (a: number | null | undefined, b: number | null, gap: number) =>
    (a == null) !== (b == null) || (a != null && b != null && Math.abs(a - b) >= gap);
  return (
    far(prev.distancePct, next.distancePct, 0.25) || // price moved >= 0.25 pts vs the target
    far(prev.rideOdds, next.rideOdds, 0.05) || // crowd moved >= 5 pts
    (prev.secsLeft > 600 && next.secsLeft <= 600) // entered the final 10 minutes
  );
}

// ---------------------------------------------------------------------------
// rules-only read (SIGNAL)
// ---------------------------------------------------------------------------

/** Annualized volatility priors: only used to scale "near" vs "far" by time left. */
const VOL: Record<Asset, number> = { BTC: 0.5, ETH: 0.65, SOL: 0.85, HYPE: 1.1, DOGE: 0.95 };
const YEAR_S = 365 * 24 * 3600;

/** Standard normal CDF (Abramowitz & Stegun 26.2.17). */
function phi(z: number) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

/** Driftless chance the call is right at expiry, from distance and time left. */
function rideChance(f: Facts): number | null {
  const { battle: b, price } = f;
  if (price == null || !(price > 0) || !(b.target_price > 0)) return null;
  const secs = f.signals.secsLeft;
  if (secs <= 0) return price === b.target_price ? 0.5 : (b.direction === "above") === price > b.target_price ? 1 : 0;
  const sigma = VOL[b.asset] * Math.sqrt(secs / YEAR_S);
  const pAbove = 1 - phi(Math.log(b.target_price / price) / sigma);
  return b.direction === "above" ? pAbove : 1 - pAbove;
}

function kolTag(f: Facts): string | null {
  const r = f.signals.kolHitRate;
  return r != null && f.kolSettled >= 3 ? `KOL ${Math.round(r * 100)}% HIT` : null;
}

export function rulesRead(f: Facts): Verdict {
  const { battle: b, signals: s } = f;
  if (b.status === "void") return { verdict: "FULL REFUND", tags: ["NO RAKE"], lean: null };

  if (b.status === "settled") {
    const won: Lean = b.outcome === "ride" || b.outcome === "fade" ? b.outcome : null;
    const tags: string[] = [];
    if (b.settle_price && b.target_price) {
      const margin = Math.abs(b.settle_price / b.target_price - 1) * 100;
      tags.push(`${won === "ride" ? "CLEARED BY" : "MISSED BY"} ${margin.toFixed(margin < 1 ? 2 : 1)}%`);
    }
    if (s.rideOdds != null && s.rideOdds !== 0.5 && won) {
      tags.push(s.rideOdds > 0.5 === (won === "ride") ? "CROWD CALLED IT" : "CROWD GOT FADED");
    }
    const k = kolTag(f);
    if (k) tags.push(k);
    return { verdict: won === "ride" ? "CALL PRINTED" : "CALL GOT REKT", tags: tags.slice(0, 3), lean: won };
  }

  const p = rideChance(f);
  const tags: string[] = [];
  if (s.secsLeft === 0) tags.push("SETTLING");
  else if (s.secsLeft <= 300) tags.push("FINAL MINUTES");
  if (s.distancePct != null && Math.abs(s.distancePct) < 0.1) tags.push("ON THE LINE");
  if (s.momentum1hPct != null && Math.abs(s.momentum1hPct) >= 0.2) {
    tags.push(`MOMENTUM FAVORS ${(b.direction === "above") === s.momentum1hPct > 0 ? "RIDE" : "FADE"}`);
  }
  if (s.rideOdds == null) tags.push("EMPTY POT");
  else tags.push(s.rideOdds >= 0.6 ? "CROWD ON RIDE" : s.rideOdds <= 0.4 ? "CROWD ON FADE" : "CROWD SPLIT");
  const k = kolTag(f);
  if (k) tags.push(k);

  if (p == null) return { verdict: "NO SIGNAL", tags: tags.slice(0, 3), lean: null };
  const verdict =
    p >= 0.9 ? "RIDE IN CONTROL" : p >= 0.65 ? "RIDE IN FRONT" : p > 0.35 ? "COIN FLIP" : p > 0.1 ? "FADE IN FRONT" : "FADE IN CONTROL";
  return { verdict, tags: tags.slice(0, 3), lean: p >= 0.65 ? "ride" : p <= 0.35 ? "fade" : null };
}

// ---------------------------------------------------------------------------
// Claude input: computed facts only; the tweet is capped at 280 chars
// ---------------------------------------------------------------------------

function timeLeft(secs: number) {
  if (secs <= 0) return "ENDED";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return h > 0 ? `${h}H ${m}M` : `${m}M`;
}

export function aiFacts(f: Facts): Record<string, unknown> {
  const b = f.battle;
  const s = f.signals;
  return {
    asset: b.asset,
    call: `${b.asset} ${b.direction.toUpperCase()} ${b.target_price}`,
    status: b.status,
    outcome: b.outcome,
    price_usd: f.price,
    settle_price_usd: b.settle_price,
    distance_to_target_pct: s.distancePct,
    momentum_1h_pct: s.momentum1hPct,
    pot_usdc: round(b.ride_pool + b.fade_pool, 2),
    ride_pool_usdc: round(b.ride_pool, 2),
    fade_pool_usdc: round(b.fade_pool, 2),
    ride_share_of_pot_pct: s.rideOdds == null ? null : round(s.rideOdds * 100, 1),
    ride_bettors: b.ride_count,
    fade_bettors: b.fade_count,
    time_left: timeLeft(s.secsLeft),
    bets_closed: f.now >= Date.parse(b.close_at),
    kol: b.kol_handle ? `@${b.kol_handle}` : null,
    kol_hit_rate_pct: s.kolHitRate == null ? null : round(s.kolHitRate * 100, 0),
    kol_settled_calls: f.kolSettled,
    call_text: b.call_text ? [...b.call_text].slice(0, 280).join("") : null,
  };
}
