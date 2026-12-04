import "./polyfill";
import type { PublicKey, TransactionInstruction } from "@solana/web3.js";
import {
  buildClaimKolFeesIxs,
  buildClaimPayoutIxs,
  buildCreateBattleIxs,
  buildPlaceBetIxs,
  DURATIONS,
  generateSlug,
  toBaseUnits,
} from "@fade/sdk";
import type { Asset, BattleRow, DirectionName, SideName } from "@/lib/types";
import { rpc } from "./chain";

/**
 * The one file that talks to @fade/sdk's instruction builders. Screens import from here,
 * so when the SDK's shapes change only this file moves. Amounts arrive in dollars and
 * leave as tUSDC base units; every builder reads chain context through /api/rpc.
 */

export type TimerLabel = keyof typeof DURATIONS;
export const TIMERS: { label: TimerLabel; seconds: number }[] = (["1H", "4H", "12H", "24H"] as const).map((label) => ({
  label,
  seconds: DURATIONS[label],
}));

export const ASSETS: Asset[] = ["BTC", "ETH", "SOL", "HYPE", "DOGE"];

/** 8 base58 chars (the program accepts 4–16 alphanumerics). */
export function newSlug(): string {
  return generateSlug(8);
}

/** Dollars (UI) -> base units, floored to the cent so MAX never overshoots the balance. */
function units(dollars: number): bigint {
  return toBaseUnits((Math.floor(dollars * 100) / 100).toFixed(2));
}

export async function placeBetIxs(args: {
  battle: Pick<BattleRow, "slug">;
  wallet: PublicKey;
  side: SideName;
  amount: number;
}): Promise<TransactionInstruction[]> {
  return buildPlaceBetIxs({ connection: rpc(), user: args.wallet, slug: args.battle.slug, side: args.side, amount: units(args.amount) });
}

/** Winnings on settle, full refund on void. */
export async function claimPayoutIxs(args: { battle: Pick<BattleRow, "slug">; wallet: PublicKey }): Promise<TransactionInstruction[]> {
  return buildClaimPayoutIxs({ connection: rpc(), user: args.wallet, slug: args.battle.slug });
}

/** One claim_kol_fees per slug. */
export async function claimKolFeesIxs(args: { slugs: string[]; wallet: PublicKey }): Promise<TransactionInstruction[]> {
  return buildClaimKolFeesIxs({ connection: rpc(), kol: args.wallet, slugs: args.slugs });
}

/** create_battle (+ the creator's opening bet when seeded), close at 80% of the timer. The KOL wallet is set later by the admin. */
export async function createBattleIxs(args: {
  slug: string;
  creator: PublicKey;
  asset: Asset;
  direction: DirectionName;
  targetPrice: number;
  durationSecs: number;
  seed?: { side: SideName; amount: number } | null;
}): Promise<TransactionInstruction[]> {
  return buildCreateBattleIxs({
    connection: rpc(),
    creator: args.creator,
    slug: args.slug,
    asset: args.asset,
    targetUsd: args.targetPrice,
    direction: args.direction,
    durationSecs: args.durationSecs,
    seed: args.seed && args.seed.amount > 0 ? { side: args.seed.side, amount: units(args.seed.amount) } : undefined,
  });
}

// ---------------------------------------------------------------- pool math

export { RAKE, computeRake, multipliers, projectedPayout, positionPayouts, finalPayout } from "./math";
