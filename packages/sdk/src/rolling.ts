// 1H BLITZ: the rolling hourly markets on SOL, BTC and ETH. Shared by scripts/rolling-markets.ts (terminal)
// and the web's /api/cron/rolling (pg_cron), so both create the same battles.
import type { Asset } from "./constants";
import type { BattleAccount } from "./types";

// TODO(NVDA): add NVDA during US market hours once (1) our Pyth key is entitled to Equity.US.NVDA/USD (the trial
// key is not), (2) NVDA is a battle asset (FEEDS in packages/sdk, the battles.asset check, the web's Asset type),
// and (3) spawns are gated to Mon-Fri 9:30-16:00 ET minus exchange holidays, with expiry inside the session.
export const ROLLING_ASSETS = ["SOL", "BTC", "ETH"] as const satisfies readonly Asset[];
export type RollingAsset = (typeof ROLLING_ASSETS)[number];

/** Clean target steps: SOL $68.50, BTC $52,100, ETH $1,605. */
const TICK: Record<RollingAsset, number> = { SOL: 0.5, BTC: 50, ETH: 5 };

const HOUR = 3600;
/** Bets lock this long before expiry. */
export const ROLLING_LOCK_SECS = 600;
/** Expiry is the first full hour at least this far out. */
const MIN_LEAD_SECS = 30 * 60;
/** Battles shorter than this are test windows (rolling-markets.ts --minutes). */
export const ROLLING_TEST_MAX_SECS = 30 * 60;
/** Never set a target from a price older than this. */
export const ROLLING_MAX_PRICE_AGE_SECS = 60;

const ET = "America/New_York";

/** Hourly window: expiry = the first full hour at least 30 min out, bets lock 10 min before it. */
export function rollingWindow(now: number): { expiry: number; close: number } {
  const expiry = Math.ceil((now + MIN_LEAD_SECS) / HOUR) * HOUR;
  return { expiry, close: expiry - ROLLING_LOCK_SECS };
}

export const isRollingTest = (b: Pick<BattleAccount, "createdTs" | "expiryTs">) => b.expiryTs - b.createdTs < ROLLING_TEST_MAX_SECS;

/** Spot rounded to the asset's tick, as a decimal string for buildCreateBattleIxs ("68.5", "52100"). */
export function rollingTarget(asset: RollingAsset, spot: number): string {
  const tick = TICK[asset];
  const decimals = (String(tick).split(".")[1] ?? "").length;
  return (Math.round(spot / tick) * tick).toFixed(decimals);
}

/** "SOL over $68.50 by 9:00 PM ET" (US Eastern, like the reels' CLOSES 7:00 PM ET). Also the row's call_text. */
export function rollingTitle(asset: string, target: number, expiryTs: number): string {
  const tick = TICK[asset as RollingAsset] ?? 1;
  const digits = tick < 1 ? 2 : 0;
  const usd = target.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${asset} over $${usd} by ${etClock(expiryTs)} ET`;
}

/** "9:00 PM" in US Eastern. */
export const etClock = (unixSecs: number) =>
  new Date(unixSecs * 1000).toLocaleTimeString("en-US", { timeZone: ET, hour: "numeric", minute: "2-digit" });
