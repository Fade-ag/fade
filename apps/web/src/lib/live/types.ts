/** Live-layer row and API shapes (docs/CONTRACT.md "Live layer"). Shared by client and server. */

import type { SideName } from "@/lib/types";

/** One chat line. `battle_slug` null = lobby. */
export interface ChatMessage {
  id: number;
  battle_slug: string | null;
  author_wallet: string;
  /** Linked X handle, lowercase, no @. */
  author_handle: string | null;
  body: string;
  created_at: string;
}

export interface ReadSignals {
  /** % move from the price to the target (+ = target above the price). null without a price. */
  distancePct: number | null;
  /** % price change over the last hour. null without history. */
  momentum1hPct: number | null;
  /** RIDE share of the pot, 0..1 (pool-implied odds). null while the pot is empty. */
  rideOdds: number | null;
  /** KOL's settled win rate, 0..1. null with no KOL or no settled calls. */
  kolHitRate: number | null;
  /** Seconds to expiry (0 once expired). */
  secsLeft: number;
}

/** GET /api/live/read/[slug] */
export interface BattleRead {
  signals: ReadSignals;
  /** At most 4 words, uppercase. */
  verdict: string;
  /** At most 3 tags of at most 3 words, uppercase. */
  tags: string[];
  /** Which side the read favors (colors the verdict); null = no edge. */
  lean: SideName | null;
  /** true = Claude wrote verdict + tags. false = rules only: label it SIGNAL, never AI. */
  ai: boolean;
  /** Battle is settled or void: this read is final, stop polling. */
  final: boolean;
  updatedAt: string;
}

/** Row of the `bettor_stats` view (rankings). */
export interface BettorStatsRow {
  wallet: string;
  handle: string | null;
  /** Battles bet on. */
  bets: number;
  /** Settled battles where the wallet's bigger side won. */
  wins: number;
  /** Payouts minus stakes over settled battles (5% rake capped at the losing pool). */
  pnl: number;
  /** Total staked, all battles. */
  volume: number;
  /** Current run of consecutive wins (most recent settled first). */
  streak: number;
}

/** GET /api/live/history */
export type HistoryPoint = [unixSec: number, price: number];
