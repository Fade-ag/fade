import type { PublicKey } from "@solana/web3.js";
import type { Asset } from "./constants";

export type Side = "ride" | "fade";
export type Direction = "above" | "below";
export type BattleStatus = "open" | "settled" | "void";
export type VoidReason = "one_sided" | "grace_expired" | "tie";

/** Onchain codes (programs/fade/src/constants.rs). */
export const SIDE_CODE: Record<Side, number> = { ride: 1, fade: 2 };
export const DIRECTION_CODE: Record<Direction, number> = { above: 0, below: 1 };
export const STATUS_CODE: Record<BattleStatus, number> = { open: 0, settled: 1, void: 2 };

export interface ConfigAccount {
  address: PublicKey;
  admin: PublicKey;
  /** Treasury wallet; protocol fees go to its USDC ATA. */
  treasury: PublicKey;
  usdcMint: PublicKey;
  /**
   * Fees, settle window, void grace and price rule for battles created from now on.
   * Each battle keeps its own copy (BattleAccount), so read those for an existing battle.
   */
  protocolFeeBps: number;
  kolFeeBps: number;
  settleWindowSecs: number;
  voidGraceSecs: number;
  minBet: bigint;
  paused: boolean;
  bump: number;
  /**
   * true: only the first Pyth update at or after expiry settles
   * (prevPublishTime < expiryTs <= publishTime). false: any update in [expiry, expiry + window].
   */
  uniquePrice: boolean;
}

export interface BattleAccount {
  address: PublicKey;
  /** USDC vault PDA (derived, not stored). */
  vault: PublicKey;
  slug: string;
  creator: PublicKey;
  /** null until the admin assigns the verified KOL (set_kol_wallet). */
  kolWallet: PublicKey | null;
  /** 0x-prefixed lowercase hex. */
  feedId: string;
  /** Symbol resolved from feedId; null for a feed the SDK doesn't list. */
  asset: Asset | null;
  targetPrice: bigint;
  targetExpo: number;
  direction: Direction;
  createdTs: number;
  closeTs: number;
  expiryTs: number;
  ridePool: bigint;
  fadePool: bigint;
  rideCount: number;
  fadeCount: number;
  status: BattleStatus;
  /** Winning side once settled; null while open or void. */
  outcome: Side | null;
  settlePrice: bigint;
  settleExpo: number;
  settlePublishTime: number;
  payoutPool: bigint;
  protocolFee: bigint;
  kolFee: bigint;
  kolFeeClaimed: boolean;
  bump: number;
  vaultBump: number;
  /** Copied from the config at create; settle and void use these, never the live config. */
  protocolFeeBps: number;
  kolFeeBps: number;
  /** A price settles if published in [expiryTs, expiryTs + settleWindowSecs]. */
  settleWindowSecs: number;
  /** Anyone may void the battle once unsettled at expiryTs + voidGraceSecs. */
  voidGraceSecs: number;
  /** true: only the first Pyth update at or after expiry settles (prevPublishTime < expiryTs). */
  uniquePrice: boolean;
}

export interface PositionAccount {
  address: PublicKey;
  battle: PublicKey;
  user: PublicKey;
  rideAmount: bigint;
  fadeAmount: bigint;
  claimed: boolean;
  bump: number;
}
