// Pure bigint math mirroring programs/fade/src/math.rs exactly (u128 floor division).
// No bigint literals: the web app's tsconfig targets ES2017.
import { BPS_DENOMINATOR, DEFAULT_FEE_BPS, USDC_DECIMALS } from "./constants";
import type { BattleAccount, PositionAccount, Side } from "./types";

const ZERO = BigInt(0);
const BPS = BigInt(BPS_DENOMINATOR);

/** Total fee (protocol + KOL bps) a battle was created with; settlement uses this, not the live config. */
export function battleFeeBps(battle: Pick<BattleAccount, "protocolFeeBps" | "kolFeeBps">): number {
  return battle.protocolFeeBps + battle.kolFeeBps;
}

/** rake = min(total x feeBps / 10000, losing). feeBps = protocol + KOL bps. */
export function computeRake(total: bigint, losing: bigint, feeBps: number = DEFAULT_FEE_BPS): bigint {
  if (losing < ZERO || losing > total) throw new RangeError("losing pool must be within [0, total]");
  const gross = (total * BigInt(feeBps)) / BPS;
  return gross < losing ? gross : losing;
}

/** protocol = floor(rake x protocolBps / (protocolBps + kolBps)); KOL gets the remainder. */
export function splitRake(rake: bigint, protocolBps: number, kolBps: number): { protocolFee: bigint; kolFee: bigint } {
  const fee = protocolBps + kolBps;
  const protocolFee = fee === 0 ? ZERO : (rake * BigInt(protocolBps)) / BigInt(fee);
  return { protocolFee, kolFee: rake - protocolFee };
}

/** Everything settle_battle records for a given winner. */
export function settlementFor(
  ridePool: bigint,
  fadePool: bigint,
  winner: Side,
  protocolBps: number,
  kolBps: number,
): { rake: bigint; protocolFee: bigint; kolFee: bigint; payoutPool: bigint } {
  const total = ridePool + fadePool;
  const rake = computeRake(total, winner === "ride" ? fadePool : ridePool, protocolBps + kolBps);
  return { rake, ...splitRake(rake, protocolBps, kolBps), payoutPool: total - rake };
}

/** floor(stake x payoutPool / winningPool); 0 when either is 0. */
export function winnerPayout(stake: bigint, payoutPool: bigint, winningPool: bigint): bigint {
  if (stake === ZERO || winningPool === ZERO) return ZERO;
  return (stake * payoutPool) / winningPool;
}

/**
 * Payout per $1 staked if that side wins, at the current pools with the same
 * capped rake. 0 for an empty side (use projectedPayout with a real amount).
 */
export function multipliers(
  ridePool: bigint,
  fadePool: bigint,
  feeBps: number = DEFAULT_FEE_BPS,
): { ride: number; fade: number } {
  const total = ridePool + fadePool;
  const mult = (win: bigint, lose: bigint) =>
    win === ZERO ? 0 : Number(total - computeRake(total, lose, feeBps)) / Number(win);
  return { ride: mult(ridePool, fadePool), fade: mult(fadePool, ridePool) };
}

/**
 * What `amount` on `side` would pay if that side wins, as if the bet were added now.
 * Fee: `feeBps` if given, else the battle's own fees when present, else DEFAULT_FEE_BPS.
 */
export function projectedPayout(
  battle: Pick<BattleAccount, "ridePool" | "fadePool"> & Partial<Pick<BattleAccount, "protocolFeeBps" | "kolFeeBps">>,
  side: Side,
  amount: bigint,
  feeBps?: number,
): bigint {
  if (feeBps === undefined) {
    feeBps =
      battle.protocolFeeBps !== undefined && battle.kolFeeBps !== undefined
        ? battle.protocolFeeBps + battle.kolFeeBps
        : DEFAULT_FEE_BPS;
  }
  const ride = battle.ridePool + (side === "ride" ? amount : ZERO);
  const fade = battle.fadePool + (side === "fade" ? amount : ZERO);
  const total = ride + fade;
  const [win, lose] = side === "ride" ? [ride, fade] : [fade, ride];
  return winnerPayout(amount, total - computeRake(total, lose, feeBps), win);
}

/** What claim_payout would transfer for this position right now (0 if open, claimed or losing). */
export function finalPayout(
  battle: Pick<BattleAccount, "status" | "outcome" | "payoutPool" | "ridePool" | "fadePool">,
  position: Pick<PositionAccount, "rideAmount" | "fadeAmount" | "claimed">,
): bigint {
  if (position.claimed) return ZERO;
  if (battle.status === "void") return position.rideAmount + position.fadeAmount;
  if (battle.status !== "settled") return ZERO;
  if (battle.outcome === "ride") return winnerPayout(position.rideAmount, battle.payoutPool, battle.ridePool);
  if (battle.outcome === "fade") return winnerPayout(position.fadeAmount, battle.payoutPool, battle.fadePool);
  return ZERO;
}

/**
 * Decimal -> integer base units. Numbers are rounded to `decimals` places;
 * strings are parsed exactly and truncated past `decimals`.
 */
export function toBaseUnits(value: number | string, decimals: number = USDC_DECIMALS): bigint {
  let s: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || Math.abs(value) >= 1e21) throw new RangeError(`invalid amount: ${value}`);
    s = value.toFixed(decimals);
  } else {
    s = value.trim().replace(/[_,]/g, "");
  }
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (m[2] === "" && (m[3] ?? "") === "")) throw new RangeError(`invalid amount: "${value}"`);
  const frac = (m[3] ?? "").slice(0, decimals).padEnd(decimals, "0");
  const units = BigInt((m[2] || "0") + frac);
  return m[1] === "-" ? -units : units;
}

export function fromBaseUnits(amount: bigint | number | string, decimals: number = USDC_DECIMALS): number {
  return Number(amount) / 10 ** decimals;
}

/** bigint = USDC base units (6 dp); number = a USD value. */
export function formatUsd(value: bigint | number, decimals = 2): string {
  const n = typeof value === "bigint" ? fromBaseUnits(value) : value;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(n);
}

/** Pyth (price, expo) -> number. */
export function priceToNumber(price: bigint | number, expo: number): number {
  return expo >= 0 ? Number(price) * 10 ** expo : Number(price) / 10 ** -expo;
}

/** USD -> Pyth integer price at `expo` (e.g. 97123.45 at -8 -> 9712345000000n). */
export function toPythPrice(usd: number | string, expo: number): bigint {
  if (expo <= 0) return toBaseUnits(usd, -expo);
  return toBaseUnits(usd, 0) / BigInt(10) ** BigInt(expo);
}
