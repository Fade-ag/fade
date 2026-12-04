import { PublicKey, type Connection, type GetProgramAccountsFilter } from "@solana/web3.js";
import { utils } from "@coral-xyz/anchor";
import { FADE_PROGRAM_ID, feedForId, type Asset } from "./constants";
import { accountDiscriminator, coder, type AccountName } from "./coder";
import { battlePda, configPda, positionPda, vaultPda } from "./pda";
import { bytesToHex } from "./bytes";
import {
  STATUS_CODE,
  type BattleAccount,
  type BattleStatus,
  type ConfigAccount,
  type Direction,
  type PositionAccount,
  type Side,
} from "./types";

// Byte offsets (from the start of the account, discriminator included) for getProgramAccounts
// memcmp filters. Battle keeps fixed-size fields first and the slug last, so these stay put.
const BATTLE_CREATOR_OFFSET = 8;
const BATTLE_KOL_WALLET_OFFSET = 40;
const BATTLE_STATUS_OFFSET = 165;
const POSITION_BATTLE_OFFSET = 8;
const POSITION_USER_OFFSET = 40;

// Decoded anchor values: BN for u64/i64, number for smaller ints, PublicKey, number[] for arrays.
type Raw = Record<string, unknown>;
const big = (v: unknown): bigint => BigInt(String(v));
const num = (v: unknown): number => Number(String(v));
const key = (v: unknown): PublicKey => v as PublicKey;

function decode(name: AccountName, data: Uint8Array): Raw {
  return coder.accounts.decode(name, data as Parameters<typeof coder.accounts.decode>[1]) as Raw;
}

export function decodeConfig(address: PublicKey, data: Uint8Array): ConfigAccount {
  const r = decode("Config", data);
  return {
    address,
    admin: key(r.admin),
    treasury: key(r.treasury),
    usdcMint: key(r.usdc_mint),
    protocolFeeBps: num(r.protocol_fee_bps),
    kolFeeBps: num(r.kol_fee_bps),
    settleWindowSecs: num(r.settle_window_secs),
    voidGraceSecs: num(r.void_grace_secs),
    minBet: big(r.min_bet),
    paused: Boolean(r.paused),
    bump: num(r.bump),
    uniquePrice: Boolean(r.unique_price),
  };
}

const STATUS_NAMES: BattleStatus[] = ["open", "settled", "void"];
const OUTCOME_NAMES: (Side | null)[] = [null, "ride", "fade"];
const DIRECTION_NAMES: Direction[] = ["above", "below"];

export function decodeBattle(address: PublicKey, data: Uint8Array): BattleAccount {
  const r = decode("Battle", data);
  const kol = key(r.kol_wallet);
  const feedId = bytesToHex(r.feed_id as number[]);
  const feed = feedForId(feedId);
  return {
    address,
    vault: vaultPda(address),
    slug: String(r.slug),
    creator: key(r.creator),
    kolWallet: kol.equals(PublicKey.default) ? null : kol,
    feedId,
    asset: feed ? (feed.symbol as Asset) : null,
    targetPrice: big(r.target_price),
    targetExpo: num(r.target_expo),
    direction: DIRECTION_NAMES[num(r.direction)] ?? "above",
    createdTs: num(r.created_ts),
    closeTs: num(r.close_ts),
    expiryTs: num(r.expiry_ts),
    ridePool: big(r.ride_pool),
    fadePool: big(r.fade_pool),
    rideCount: num(r.ride_count),
    fadeCount: num(r.fade_count),
    status: STATUS_NAMES[num(r.status)] ?? "open",
    outcome: OUTCOME_NAMES[num(r.outcome)] ?? null,
    settlePrice: big(r.settle_price),
    settleExpo: num(r.settle_expo),
    settlePublishTime: num(r.settle_publish_time),
    payoutPool: big(r.payout_pool),
    protocolFee: big(r.protocol_fee),
    kolFee: big(r.kol_fee),
    kolFeeClaimed: Boolean(r.kol_fee_claimed),
    bump: num(r.bump),
    vaultBump: num(r.vault_bump),
    protocolFeeBps: num(r.protocol_fee_bps),
    kolFeeBps: num(r.kol_fee_bps),
    settleWindowSecs: num(r.settle_window_secs),
    voidGraceSecs: num(r.void_grace_secs),
    uniquePrice: Boolean(r.unique_price),
  };
}

export function decodePosition(address: PublicKey, data: Uint8Array): PositionAccount {
  const r = decode("Position", data);
  return {
    address,
    battle: key(r.battle),
    user: key(r.user),
    rideAmount: big(r.ride_amount),
    fadeAmount: big(r.fade_amount),
    claimed: Boolean(r.claimed),
    bump: num(r.bump),
  };
}

/** A slug (4-16 chars) or a base58 battle address. */
export function resolveBattleAddress(slugOrAddress: string | PublicKey): PublicKey {
  if (typeof slugOrAddress !== "string") return slugOrAddress;
  return slugOrAddress.length <= 16 ? battlePda(slugOrAddress) : new PublicKey(slugOrAddress);
}

function owned(info: { owner: PublicKey } | null): boolean {
  return !!info && info.owner.equals(FADE_PROGRAM_ID);
}

export async function fetchConfig(connection: Connection): Promise<ConfigAccount | null> {
  const address = configPda();
  const info = await connection.getAccountInfo(address);
  return info && owned(info) ? decodeConfig(address, info.data) : null;
}

export async function fetchBattle(
  connection: Connection,
  slugOrAddress: string | PublicKey,
): Promise<BattleAccount | null> {
  const address = resolveBattleAddress(slugOrAddress);
  const info = await connection.getAccountInfo(address);
  return info && owned(info) ? decodeBattle(address, info.data) : null;
}

function discFilter(name: AccountName): GetProgramAccountsFilter {
  return { memcmp: { offset: 0, bytes: utils.bytes.bs58.encode(accountDiscriminator(name)) } };
}
function keyFilter(offset: number, k: PublicKey): GetProgramAccountsFilter {
  return { memcmp: { offset, bytes: k.toBase58() } };
}

/** All battles, newest first. Optional server-side filters. */
export async function fetchAllBattles(
  connection: Connection,
  filter: { status?: BattleStatus; creator?: PublicKey; kolWallet?: PublicKey } = {},
): Promise<BattleAccount[]> {
  const filters: GetProgramAccountsFilter[] = [discFilter("Battle")];
  if (filter.status) {
    filters.push({
      memcmp: { offset: BATTLE_STATUS_OFFSET, bytes: utils.bytes.bs58.encode([STATUS_CODE[filter.status]]) },
    });
  }
  if (filter.creator) filters.push(keyFilter(BATTLE_CREATOR_OFFSET, filter.creator));
  if (filter.kolWallet) filters.push(keyFilter(BATTLE_KOL_WALLET_OFFSET, filter.kolWallet));
  const accounts = await connection.getProgramAccounts(FADE_PROGRAM_ID, { filters });
  return accounts
    .map((a) => decodeBattle(a.pubkey, a.account.data))
    .sort((a, b) => b.createdTs - a.createdTs);
}

export async function fetchPosition(
  connection: Connection,
  battle: PublicKey | string,
  user: PublicKey,
): Promise<PositionAccount | null> {
  const address = positionPda(resolveBattleAddress(battle), user);
  const info = await connection.getAccountInfo(address);
  return info && owned(info) ? decodePosition(address, info.data) : null;
}

/** Open (unclaimed or losing) positions of one battle. Claimed positions are closed onchain. */
export async function fetchPositionsForBattle(
  connection: Connection,
  battle: PublicKey | string,
): Promise<PositionAccount[]> {
  const accounts = await connection.getProgramAccounts(FADE_PROGRAM_ID, {
    filters: [discFilter("Position"), keyFilter(POSITION_BATTLE_OFFSET, resolveBattleAddress(battle))],
  });
  return accounts.map((a) => decodePosition(a.pubkey, a.account.data));
}

/** Every position account a wallet still holds, across battles. */
export async function fetchPositionsForUser(connection: Connection, user: PublicKey): Promise<PositionAccount[]> {
  const accounts = await connection.getProgramAccounts(FADE_PROGRAM_ID, {
    filters: [discFilter("Position"), keyFilter(POSITION_USER_OFFSET, user)],
  });
  return accounts.map((a) => decodePosition(a.pubkey, a.account.data));
}
