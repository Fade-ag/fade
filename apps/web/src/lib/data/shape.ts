import { price as fmtPrice } from "@/lib/format";
import type { BattleRow, DirectionName, KolStatsRow, PositionRow, SideName } from "@/lib/types";

/** Pure battle helpers shared by server pages and client components. */

export type FeedFilter = "hot" | "ending" | "pot" | "settled";

export const FEED_FILTERS: { id: FeedFilter; label: string }[] = [
  { id: "hot", label: "HOT" },
  { id: "ending", label: "ENDING SOON" },
  { id: "pot", label: "BIGGEST POT" },
  { id: "settled", label: "SETTLED" },
];

export function dirSymbol(direction: DirectionName) {
  return direction === "above" ? ">" : "<";
}

/** "BTC < $58,000" */
export function targetLine(b: Pick<BattleRow, "asset" | "direction" | "target_price">) {
  return `${b.asset} ${dirSymbol(b.direction)} ${fmtPrice(b.target_price)}`;
}

export function pot(b: Pick<BattleRow, "ride_pool" | "fade_pool">) {
  return (b.ride_pool || 0) + (b.fade_pool || 0);
}

/** Which side is winning at `price`: the call is right (ride) or wrong (fade). Exact tie = null. */
export function leader(direction: DirectionName, price: number | null | undefined, target: number): SideName | null {
  if (price == null || !Number.isFinite(price) || price === target) return null;
  const callRight = direction === "above" ? price > target : price < target;
  return callRight ? "ride" : "fade";
}

export type PhaseKind = "open" | "locked" | "settling" | "settled" | "void";

export interface Phase {
  kind: PhaseKind;
  /** ms timestamp the current countdown runs to (open: close_at, locked: expiry_at). */
  until: number | null;
}

/** Battle lifecycle at `now` (ms). now = 0 means "unknown yet" (server render). */
export function phaseOf(b: Pick<BattleRow, "status" | "close_at" | "expiry_at">, now: number): Phase {
  if (b.status === "settled") return { kind: "settled", until: null };
  if (b.status === "void") return { kind: "void", until: null };
  const close = Date.parse(b.close_at);
  const expiry = Date.parse(b.expiry_at);
  if (!now) return { kind: "open", until: close };
  if (now < close) return { kind: "open", until: close };
  if (now < expiry) return { kind: "locked", until: expiry };
  return { kind: "settling", until: null };
}

export const PHASE_LABEL: Record<PhaseKind, string> = {
  open: "BETS CLOSE IN",
  locked: "SETTLES IN",
  settling: "SETTLING…",
  settled: "SETTLED",
  void: "VOID",
};

/** Result stamp copy: the KOL's call printed or got rekt. */
export function resultLabel(b: Pick<BattleRow, "status" | "outcome">) {
  if (b.status === "void") return "REFUND";
  if (b.status !== "settled") return null;
  return b.outcome === "ride" ? "PRINTED" : "GOT REKT";
}

/** Bigger X avatar: Twitter serves *_normal (48px) by default. */
export function avatarSrc(url: string | null | undefined, handle: string | null | undefined, big = false) {
  if (url) return big ? url.replace(/_normal(\.[a-z]+)$/i, "_400x400$1") : url.replace(/_normal(\.[a-z]+)$/i, "_bigger$1");
  if (handle) return `https://unavatar.io/x/${encodeURIComponent(handle)}`;
  return null;
}

/** kol_stats.win_rate may arrive as 0..1 or 0..100. Returns 0..100 or null. */
export function winRatePct(row: Pick<KolStatsRow, "win_rate" | "wins" | "settled">) {
  if (row.win_rate != null && Number.isFinite(Number(row.win_rate))) {
    const v = Number(row.win_rate);
    return v <= 1 ? v * 100 : v;
  }
  return row.settled > 0 ? (row.wins / row.settled) * 100 : null;
}

export function losses(row: Pick<KolStatsRow, "wins" | "settled">) {
  return Math.max(0, (row.settled || 0) - (row.wins || 0));
}

const num = (v: unknown, d = 0) => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : d;
};

/** Supabase numeric columns can arrive as strings: coerce once at the edge. */
export function normalizeBattle(r: Record<string, unknown>): BattleRow {
  const row = r as unknown as BattleRow;
  return {
    ...row,
    kol_handle: row.kol_handle ? String(row.kol_handle).replace(/^@/, "").toLowerCase() : null,
    kol_verified: Boolean(row.kol_verified),
    target_price: num(row.target_price),
    ride_pool: num(row.ride_pool),
    fade_pool: num(row.fade_pool),
    ride_count: num(row.ride_count),
    fade_count: num(row.fade_count),
    settle_price: row.settle_price == null ? null : num(row.settle_price),
    protocol_fee: num(row.protocol_fee),
    kol_fee: num(row.kol_fee),
    kol_fee_claimed: Boolean(row.kol_fee_claimed),
    battle_type: row.battle_type === "ROLLING" ? "ROLLING" : "KOL",
  };
}

/** A house market (1H BLITZ): no KOL behind it, the call is its title. */
export function isRolling(b: Pick<BattleRow, "battle_type">) {
  return b.battle_type === "ROLLING";
}

export function normalizeKolStats(r: Record<string, unknown>): KolStatsRow {
  const row = r as unknown as KolStatsRow;
  return {
    ...row,
    handle: String(row.handle ?? "").toLowerCase(),
    battles: num(row.battles),
    settled: num(row.settled),
    wins: num(row.wins),
    win_rate: row.win_rate == null ? null : num(row.win_rate),
    volume: num(row.volume),
    unclaimed_fees: num(row.unclaimed_fees),
  };
}

export function normalizePosition(r: Record<string, unknown>): PositionRow {
  const row = r as unknown as PositionRow;
  return { ...row, ride_amount: num(row.ride_amount), fade_amount: num(row.fade_amount), claimed: Boolean(row.claimed) };
}
