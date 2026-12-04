import type { BattleRow, PositionRow, SideName } from "@/lib/types";

/**
 * Pool math, mirroring CONTRACT.md: 5% rake capped at the losing pool, one-sided pool =
 * VOID refund. Pure (server-safe). Re-exported by ./sdk for client code.
 */

export const RAKE = 0.05;

/** Rake taken if `side` wins: 5% of the pot, capped at the losing pool. */
export function computeRake(ridePool: number, fadePool: number, winner: SideName) {
  const pot = ridePool + fadePool;
  const losing = winner === "ride" ? fadePool : ridePool;
  return Math.min(pot * RAKE, losing);
}

/** Payout per $1 staked on each side if it wins, at the current pools. 0 = nobody on that side yet. */
export function multipliers(ridePool: number, fadePool: number): { ride: number; fade: number } {
  const pot = ridePool + fadePool;
  const m = (own: number, winner: SideName) => (own > 0 ? (pot - computeRake(ridePool, fadePool, winner)) / own : 0);
  return { ride: m(ridePool, "ride"), fade: m(fadePool, "fade") };
}

/** What a new `amount` on `side` pays (stake included) if that side wins, after it joins the pool. */
export function projectedPayout(ridePool: number, fadePool: number, side: SideName, amount: number) {
  if (!(amount > 0)) return 0;
  const r = ridePool + (side === "ride" ? amount : 0);
  const f = fadePool + (side === "fade" ? amount : 0);
  const own = side === "ride" ? r : f;
  return (amount * (r + f - computeRake(r, f, side))) / own;
}

/** Existing position's payout if each side wins at the current pools. */
export function positionPayouts(ridePool: number, fadePool: number, pos: Pick<PositionRow, "ride_amount" | "fade_amount">) {
  const pot = ridePool + fadePool;
  const ifRide = ridePool > 0 ? (pos.ride_amount * (pot - computeRake(ridePool, fadePool, "ride"))) / ridePool : 0;
  const ifFade = fadePool > 0 ? (pos.fade_amount * (pot - computeRake(ridePool, fadePool, "fade"))) / fadePool : 0;
  return { ifRide, ifFade };
}

/** Claimable at settlement: winners' share, full refund on VOID, 0 otherwise. */
export function finalPayout(
  battle: Pick<BattleRow, "status" | "outcome" | "ride_pool" | "fade_pool" | "protocol_fee" | "kol_fee">,
  pos: Pick<PositionRow, "ride_amount" | "fade_amount">,
) {
  if (battle.status === "void") return pos.ride_amount + pos.fade_amount;
  if (battle.status !== "settled" || !battle.outcome) return 0;
  const own = battle.outcome === "ride" ? battle.ride_pool : battle.fade_pool;
  const stake = battle.outcome === "ride" ? pos.ride_amount : pos.fade_amount;
  if (!(own > 0) || !(stake > 0)) return 0;
  const recorded = (battle.protocol_fee ?? 0) + (battle.kol_fee ?? 0);
  const rake = recorded > 0 ? recorded : computeRake(battle.ride_pool, battle.fade_pool, battle.outcome);
  return (stake * (battle.ride_pool + battle.fade_pool - rake)) / own;
}
