import { battleFeeBps, fromBaseUnits, projectedPayout, toBaseUnits, type BattleAccount } from "@fade/sdk";
import { dirSymbol, normalizeBattle, normalizePosition } from "@/lib/data/shape";
import { price as fmtPrice } from "@/lib/format";
import { isDevnet } from "@/lib/server/env";
import { describeError } from "@/lib/server/http";
import { solanaConnection } from "@/lib/server/solana";
import { loadBattles } from "@/lib/server/sync";
import type { BattleRow, PositionRow } from "@/lib/types";
import { finalPayout } from "@/lib/wallet/math";
import type { FadeBet, Holding } from "../types";
import { portfolioDb } from "./auth";

/**
 * FADE · DEVNET: the user's unclaimed positions. Open battles show live payouts from the
 * chain's current pools with the battle's own fees (SDK projectedPayout); settled or void
 * ones from the last week show what is waiting to be claimed.
 */

const RECENT_MS = 7 * 86_400_000;
const CHAIN_TIMEOUT_MS = 4_000;

const zero = BigInt(0);

/** Payout if `side` wins for an existing stake: take the stake out of the pool, then add it back. */
function payoutIf(pools: { ridePool: bigint; fadePool: bigint }, side: "ride" | "fade", stake: bigint, feeBps?: number) {
  if (stake <= zero) return 0;
  const base = {
    ridePool: side === "ride" ? pools.ridePool - stake : pools.ridePool,
    fadePool: side === "fade" ? pools.fadePool - stake : pools.fadePool,
  };
  if (base.ridePool < zero || base.fadePool < zero) return 0;
  return fromBaseUnits(projectedPayout(base, side, stake, feeBps));
}

async function chainBattles(slugs: string[]): Promise<Map<string, BattleAccount>> {
  if (!slugs.length) return new Map();
  try {
    return await Promise.race([
      loadBattles(solanaConnection(), slugs),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("chain read timed out")), CHAIN_TIMEOUT_MS)),
    ]);
  } catch (e) {
    console.warn(`[portfolio] fade chain read: ${describeError(e)}`);
    return new Map();
  }
}

export async function fadeHoldings(wallets: string[]): Promise<Holding[]> {
  if (!wallets.length) return [];
  const db = portfolioDb();
  const pos = await db.from("positions").select("*").in("wallet", wallets).eq("claimed", false).limit(200);
  if (pos.error) throw new Error(`positions: ${pos.error.message}`);
  const positions = ((pos.data ?? []) as Record<string, unknown>[]).map(normalizePosition);
  if (!positions.length) return [];

  const slugs = [...new Set(positions.map((p) => p.battle_slug))];
  const bat = await db.from("battles").select("*").in("slug", slugs);
  if (bat.error) throw new Error(`battles: ${bat.error.message}`);
  const battles = new Map(((bat.data ?? []) as Record<string, unknown>[]).map((r) => [String(r.slug), normalizeBattle(r)]));

  // One stake per battle across the user's wallets.
  const stakes = new Map<string, { ride: number; fade: number; wallets: PositionRow[] }>();
  for (const p of positions) {
    const s = stakes.get(p.battle_slug) ?? { ride: 0, fade: 0, wallets: [] };
    s.ride += p.ride_amount;
    s.fade += p.fade_amount;
    s.wallets.push(p);
    stakes.set(p.battle_slug, s);
  }

  const now = Date.now();
  const openSlugs = slugs.filter((s) => battles.get(s)?.status === "open");
  const chain = await chainBattles(openSlugs);
  const network = isDevnet() ? "devnet" : "mainnet";

  const out: Holding[] = [];
  for (const [slug, s] of stakes) {
    const b = battles.get(slug);
    if (!b || !(s.ride + s.fade > 0)) continue;
    let bet: FadeBet;
    if (b.status === "open") {
      const acct = chain.get(slug);
      const pools = acct ?? { ridePool: toBaseUnits(b.ride_pool), fadePool: toBaseUnits(b.fade_pool) };
      const fee = acct ? battleFeeBps(acct) : undefined; // undefined = SDK default (5%)
      bet = betOf(b, s, {
        ifRide: payoutIf(pools, "ride", toBaseUnits(s.ride), fee),
        ifFade: payoutIf(pools, "fade", toBaseUnits(s.fade), fee),
        pot: fromBaseUnits(pools.ridePool + pools.fadePool),
        claimable: 0,
      });
    } else {
      const done = Date.parse(b.settled_at ?? b.expiry_at);
      if (Number.isFinite(done) && now - done > RECENT_MS) continue;
      const claimable = s.wallets.reduce((sum, p) => sum + finalPayout(b, p), 0);
      if (!(claimable > 0)) continue; // lost: nothing left to show or claim
      bet = betOf(b, s, { ifRide: 0, ifFade: 0, pot: b.ride_pool + b.fade_pool, claimable });
    }
    out.push({
      id: `fade:${slug}`,
      source: "fade",
      symbol: b.asset,
      name: `${b.asset} ${dirSymbol(b.direction)} ${fmtPrice(b.target_price)}`,
      amount: null,
      price: null,
      value: b.status === "open" ? s.ride + s.fade : bet.claimable,
      change24hPct: null,
      tags: [b.asset],
      priceSource: null,
      market: "24/7",
      network,
      liveAsset: null,
      liveTicker: null,
      bet,
    });
  }
  // Live first (soonest close), then claimables.
  out.sort((a, b) => {
    const ao = a.bet!.status === "open" ? 0 : 1;
    const bo = b.bet!.status === "open" ? 0 : 1;
    return ao - bo || Date.parse(a.bet!.expiryAt) - Date.parse(b.bet!.expiryAt);
  });
  return out;
}

function betOf(
  b: BattleRow,
  s: { ride: number; fade: number },
  x: { ifRide: number; ifFade: number; pot: number; claimable: number },
): FadeBet {
  return {
    slug: b.slug,
    asset: b.asset,
    direction: b.direction,
    target: b.target_price,
    side: s.ride > 0 && s.fade > 0 ? "both" : s.ride > 0 ? "ride" : "fade",
    rideStake: s.ride,
    fadeStake: s.fade,
    ifRide: x.ifRide,
    ifFade: x.ifFade,
    pot: x.pot,
    closeAt: b.close_at,
    expiryAt: b.expiry_at,
    status: b.status,
    outcome: b.outcome,
    claimable: x.claimable,
  };
}
