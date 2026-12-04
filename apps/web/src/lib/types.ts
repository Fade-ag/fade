/** Row shapes shared by pages, API routes and realtime handlers (mirror docs/CONTRACT.md). */

export type Asset = "BTC" | "ETH" | "SOL" | "HYPE" | "DOGE";
export type SideName = "ride" | "fade";
export type DirectionName = "above" | "below";
export type StatusName = "open" | "settled" | "void";
/** KOL = a KOL call or a user-created battle; ROLLING = a house market (1H BLITZ, scripts/rolling-markets.ts). */
export type BattleType = "KOL" | "ROLLING";

export interface BattleRow {
  slug: string;
  address: string;
  creator: string;
  kol_handle: string | null;
  kol_name: string | null;
  kol_avatar_url: string | null;
  kol_verified: boolean;
  tweet_id: string | null;
  tweet_url: string | null;
  call_text: string | null;
  asset: Asset;
  feed_id: string;
  direction: DirectionName;
  target_price: number;
  created_at: string;
  close_at: string;
  expiry_at: string;
  ride_pool: number;
  fade_pool: number;
  /** ride_pool + fade_pool, stored by the backend. */
  pot?: number;
  ride_count: number;
  fade_count: number;
  status: StatusName;
  outcome: SideName | null;
  settle_price: number | null;
  settled_at: string | null;
  protocol_fee: number;
  kol_fee: number;
  kol_fee_claimed: boolean;
  kol_wallet: string | null;
  /** Missing on rows read before the column existed: treat as KOL. */
  battle_type?: BattleType;
  updated_at: string;
}

export interface BetRow {
  signature: string;
  battle_slug: string;
  wallet: string;
  side: SideName;
  amount: number;
  created_at: string;
}

export interface PositionRow {
  battle_slug: string;
  wallet: string;
  ride_amount: number;
  fade_amount: number;
  claimed: boolean;
}

export interface KolStatsRow {
  handle: string;
  name: string | null;
  avatar_url: string | null;
  battles: number;
  settled: number;
  wins: number;
  win_rate: number | null;
  volume: number;
  unclaimed_fees: number;
}

export interface GlobalStats {
  totalVolume: number;
  liveCount: number;
  battles: number;
}

export interface PriceTick {
  price: number;
  conf: number;
  publishTime: number;
}
