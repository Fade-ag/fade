import * as anchor from "@coral-xyz/anchor";
import {
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  TransactionInstruction,
  type AccountMeta,
  type Connection,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  BET_CLOSE_FRACTION,
  ENV_USDC_MINT,
  FADE_PROGRAM_ID,
  FEEDS,
  MAX_BATTLE_DURATION_SECS,
  MIN_BATTLE_DURATION_SECS,
  SLUG_REGEX,
  type Asset,
} from "./constants";
import { IDL, coder } from "./coder";
import { fetchConfig } from "./accounts";
import { battlePda, configPda, positionPda, programDataPda, vaultPda } from "./pda";
import { hexToBytes, view } from "./bytes";
import { toPythPrice } from "./math";
import { DIRECTION_CODE, SIDE_CODE, type Direction, type Side } from "./types";

// ------------------------------------------------------------------ low level

type IxName =
  | "initialize_config"
  | "update_config"
  | "create_battle"
  | "place_bet"
  | "settle_battle"
  | "void_battle"
  | "claim_payout"
  | "set_kol_wallet"
  | "claim_kol_fees";

interface IdlAccount {
  name: string;
  writable?: boolean;
  signer?: boolean;
  address?: string;
}

/** Account metas in IDL order; fixed-address accounts (token/system programs) fill themselves in. */
function accountMetas(name: IxName, accounts: Record<string, PublicKey>): AccountMeta[] {
  const ix = IDL.instructions.find((i) => i.name === name);
  if (!ix) throw new Error(`IDL has no instruction ${name}`);
  return (ix.accounts as IdlAccount[]).map((a) => {
    const pubkey = accounts[a.name] ?? (a.address ? new PublicKey(a.address) : undefined);
    if (!pubkey) throw new Error(`${name}: missing account ${a.name}`);
    return { pubkey, isSigner: !!a.signer, isWritable: !!a.writable };
  });
}

function programIx(name: IxName, args: Record<string, unknown>, accounts: Record<string, PublicKey>): TransactionInstruction {
  return new TransactionInstruction({
    programId: FADE_PROGRAM_ID,
    keys: accountMetas(name, accounts),
    data: coder.instruction.encode(name, args),
  });
}

function assertSlug(slug: string): void {
  if (!SLUG_REGEX.test(slug)) throw new Error(`invalid slug "${slug}": 4-16 chars [A-Za-z0-9]`);
}

function assertAmount(amount: unknown): bigint {
  if (typeof amount !== "bigint") {
    throw new TypeError("amount must be a bigint in USDC base units (use toBaseUnits(usd))");
  }
  if (amount <= BigInt(0)) throw new RangeError("amount must be > 0");
  return amount;
}

// Node's ESM loader can't see anchor's CJS `BN` re-export (scripts under tsx), so fall back
// to the CJS default object there; bundlers resolve the ESM build and see BN directly.
const CJS_DEFAULT = "default";
type BNCtor = new (value: string) => unknown;
const BN: BNCtor =
  (anchor as unknown as { BN?: BNCtor }).BN ?? (anchor as unknown as Record<string, { BN: BNCtor }>)[CJS_DEFAULT].BN;
const bn = (v: bigint | number) => new BN(v.toString());

export function usdcAta(owner: PublicKey, usdcMint: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(usdcMint, owner, true, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);
}

function ataIdempotentIx(payer: PublicKey, owner: PublicKey, usdcMint: PublicKey): TransactionInstruction {
  return createAssociatedTokenAccountIdempotentInstruction(
    payer,
    usdcAta(owner, usdcMint),
    owner,
    usdcMint,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );
}

// ------------------------------------------------------------------ chain context

const mintCache = new Map<string, PublicKey>();

/**
 * USDC mint for instructions: explicit arg, else NEXT_PUBLIC_USDC_MINT, else the
 * onchain config (cached per RPC endpoint).
 */
export async function resolveUsdcMint(connection?: Connection, usdcMint?: PublicKey | string): Promise<PublicKey> {
  if (usdcMint) return new PublicKey(usdcMint);
  if (ENV_USDC_MINT) return ENV_USDC_MINT;
  if (!connection) throw new Error("USDC mint unknown: pass usdcMint or connection, or set NEXT_PUBLIC_USDC_MINT");
  const cacheKey = `${connection.rpcEndpoint}|${FADE_PROGRAM_ID.toBase58()}`;
  const cached = mintCache.get(cacheKey);
  if (cached) return cached;
  const config = await fetchConfig(connection);
  if (!config) throw new Error(`FADE config not initialized for program ${FADE_PROGRAM_ID.toBase58()}`);
  mintCache.set(cacheKey, config.usdcMint);
  return config.usdcMint;
}

/** Cluster unix time from the Clock sysvar (what the program validates against). */
export async function getChainTime(connection: Connection): Promise<number> {
  const info = await connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY, "confirmed");
  if (!info) throw new Error("Clock sysvar unavailable");
  return Number(view(info.data).getBigInt64(32, true));
}

// ------------------------------------------------------------------ user builders

export interface CreateBattleArgs {
  connection: Connection;
  creator: PublicKey;
  slug: string;
  asset: Asset;
  /** Target price in USD (converted at the feed's expo). */
  targetUsd: number | string;
  direction: Direction;
  durationSecs: number;
  /** Optional opening bet by the creator. */
  seed?: { side: Side; amount: bigint };
  usdcMint?: PublicKey;
  /** Unix seconds to schedule from; default = cluster clock. */
  now?: number;
  /**
   * Unix seconds betting closes, in (now, expiry]; default now + floor(0.8 x duration).
   * The program takes any close time in that range (rolling markets lock 10 min before expiry).
   */
  closeTs?: number;
}

/**
 * create_battle (+ creator ATA and place_bet when seeding). close = `closeTs`, else now + floor(0.8 x duration).
 * The battle starts without a KOL wallet; the admin assigns it later (buildSetKolWalletIx).
 */
export async function buildCreateBattleIxs(args: CreateBattleArgs): Promise<TransactionInstruction[]> {
  const { connection, creator, slug, asset, direction, durationSecs } = args;
  assertSlug(slug);
  const feed = FEEDS[asset];
  if (!feed) throw new Error(`unknown asset ${asset}`);
  if (!(direction in DIRECTION_CODE)) throw new Error(`invalid direction ${direction}`);
  if (!Number.isInteger(durationSecs) || durationSecs < MIN_BATTLE_DURATION_SECS || durationSecs > MAX_BATTLE_DURATION_SECS) {
    throw new RangeError(`durationSecs must be an integer in [${MIN_BATTLE_DURATION_SECS}, ${MAX_BATTLE_DURATION_SECS}]`);
  }
  const targetPrice = toPythPrice(args.targetUsd, feed.expo);
  if (targetPrice <= BigInt(0)) throw new RangeError("targetUsd must be > 0");
  const seedAmount = args.seed ? assertAmount(args.seed.amount) : null;

  const [usdcMint, now] = await Promise.all([
    resolveUsdcMint(connection, args.usdcMint),
    args.now !== undefined ? Promise.resolve(args.now) : getChainTime(connection).catch(() => Math.floor(Date.now() / 1000)),
  ]);
  const expiryTs = now + durationSecs;
  const closeTs = args.closeTs ?? now + Math.floor(BET_CLOSE_FRACTION * durationSecs);
  if (!Number.isInteger(closeTs) || closeTs <= now || closeTs > expiryTs) {
    throw new RangeError("closeTs must be an integer after now and at or before expiry");
  }
  const battle = battlePda(slug);

  const ixs = [
    programIx(
      "create_battle",
      {
        slug,
        feed_id: Array.from(hexToBytes(feed.feedId)),
        target_price: bn(targetPrice),
        target_expo: feed.expo,
        direction: DIRECTION_CODE[direction],
        close_ts: bn(closeTs),
        expiry_ts: bn(expiryTs),
      },
      {
        creator,
        config: configPda(),
        battle,
        vault: vaultPda(battle),
        usdc_mint: usdcMint,
      },
    ),
  ];
  if (args.seed && seedAmount !== null) {
    ixs.push(ataIdempotentIx(creator, creator, usdcMint), placeBetIx(creator, slug, args.seed.side, seedAmount, usdcMint));
  }
  return ixs;
}

function placeBetIx(user: PublicKey, slug: string, side: Side, amount: bigint, usdcMint: PublicKey): TransactionInstruction {
  if (!(side in SIDE_CODE)) throw new Error(`invalid side ${side}`);
  const battle = battlePda(slug);
  return programIx(
    "place_bet",
    { side: SIDE_CODE[side], amount: bn(amount) },
    {
      user,
      config: configPda(),
      battle,
      vault: vaultPda(battle),
      usdc_mint: usdcMint,
      user_token: usdcAta(user, usdcMint),
      position: positionPda(battle, user),
    },
  );
}

/** Idempotent user USDC ATA + place_bet. `amount` is bigint base units. */
export async function buildPlaceBetIxs(args: {
  connection: Connection;
  user: PublicKey;
  slug: string;
  side: Side;
  amount: bigint;
  usdcMint?: PublicKey;
}): Promise<TransactionInstruction[]> {
  assertSlug(args.slug);
  const amount = assertAmount(args.amount);
  const usdcMint = await resolveUsdcMint(args.connection, args.usdcMint);
  return [ataIdempotentIx(args.user, args.user, usdcMint), placeBetIx(args.user, args.slug, args.side, amount, usdcMint)];
}

/** Idempotent user USDC ATA + claim_payout (refund on void, winnings on settle). */
export async function buildClaimPayoutIxs(args: {
  connection?: Connection;
  user: PublicKey;
  slug: string;
  usdcMint?: PublicKey;
}): Promise<TransactionInstruction[]> {
  assertSlug(args.slug);
  const usdcMint = await resolveUsdcMint(args.connection, args.usdcMint);
  const battle = battlePda(args.slug);
  return [
    ataIdempotentIx(args.user, args.user, usdcMint),
    programIx(
      "claim_payout",
      {},
      {
        user: args.user,
        config: configPda(),
        battle,
        vault: vaultPda(battle),
        usdc_mint: usdcMint,
        user_token: usdcAta(args.user, usdcMint),
        position: positionPda(battle, args.user),
      },
    ),
  ];
}

/** One claim_kol_fees per slug (the program creates the KOL's USDC ATA if needed). */
export async function buildClaimKolFeesIxs(args: {
  kol: PublicKey;
  slugs: string[];
  connection?: Connection;
  usdcMint?: PublicKey;
}): Promise<TransactionInstruction[]> {
  args.slugs.forEach(assertSlug);
  const usdcMint = await resolveUsdcMint(args.connection, args.usdcMint);
  return args.slugs.map((slug) => {
    const battle = battlePda(slug);
    return programIx(
      "claim_kol_fees",
      {},
      {
        kol: args.kol,
        config: configPda(),
        battle,
        vault: vaultPda(battle),
        usdc_mint: usdcMint,
        kol_token: usdcAta(args.kol, usdcMint),
      },
    );
  });
}

// ------------------------------------------------------------------ admin / keeper builders

/** Admin only, and only while the battle's KOL wallet is unset. */
export function buildSetKolWalletIx(args: { admin: PublicKey; slug: string; kolWallet: PublicKey }): TransactionInstruction {
  assertSlug(args.slug);
  return programIx(
    "set_kol_wallet",
    { kol_wallet: args.kolWallet },
    { admin: args.admin, config: configPda(), battle: battlePda(args.slug) },
  );
}

/** Permissionless: one-sided after expiry, or any open battle after expiry + the battle's void grace. */
export function buildVoidBattleIx(args: { slug: string }): TransactionInstruction {
  assertSlug(args.slug);
  return programIx("void_battle", {}, { battle: battlePda(args.slug) });
}

/** Permissionless settle against a PriceUpdateV2 account. `treasury` is the config's treasury wallet. */
export function buildSettleBattleIx(args: {
  slug: string;
  priceUpdate: PublicKey;
  treasury: PublicKey;
  usdcMint: PublicKey;
}): TransactionInstruction {
  assertSlug(args.slug);
  const battle = battlePda(args.slug);
  return programIx(
    "settle_battle",
    {},
    {
      battle,
      vault: vaultPda(battle),
      config: configPda(),
      price_update: args.priceUpdate,
      usdc_mint: args.usdcMint,
      treasury_token: usdcAta(args.treasury, args.usdcMint),
    },
  );
}

/**
 * Signer must be the program's upgrade authority (front-running guard).
 * uniquePrice: true = only the first Pyth update at or after expiry settles (mainnet);
 * false = any update in the settle window (devnet, so free sponsored feeds keep working).
 */
export function buildInitializeConfigIx(args: {
  admin: PublicKey;
  treasury: PublicKey;
  usdcMint: PublicKey;
  protocolFeeBps: number;
  kolFeeBps: number;
  settleWindowSecs: number;
  voidGraceSecs: number;
  minBet: bigint;
  uniquePrice: boolean;
}): TransactionInstruction {
  return programIx(
    "initialize_config",
    {
      protocol_fee_bps: args.protocolFeeBps,
      kol_fee_bps: args.kolFeeBps,
      settle_window_secs: args.settleWindowSecs,
      void_grace_secs: args.voidGraceSecs,
      min_bet: bn(args.minBet),
      unique_price: args.uniquePrice,
    },
    {
      admin: args.admin,
      config: configPda(),
      treasury: args.treasury,
      usdc_mint: args.usdcMint,
      program: FADE_PROGRAM_ID,
      program_data: programDataPda(),
    },
  );
}

export interface UpdateConfigFields {
  admin?: PublicKey;
  treasury?: PublicKey;
  protocolFeeBps?: number;
  kolFeeBps?: number;
  settleWindowSecs?: number;
  voidGraceSecs?: number;
  minBet?: bigint;
  paused?: boolean;
  uniquePrice?: boolean;
}

/** Admin only. Applies to battles created afterwards; existing battles keep the values they copied at create. */
export function buildUpdateConfigIx(args: { admin: PublicKey; changes: UpdateConfigFields }): TransactionInstruction {
  const c = args.changes;
  const opt = <T>(v: T | undefined) => (v === undefined ? null : v);
  return programIx(
    "update_config",
    {
      args: {
        admin: opt(c.admin),
        treasury: opt(c.treasury),
        protocol_fee_bps: opt(c.protocolFeeBps),
        kol_fee_bps: opt(c.kolFeeBps),
        settle_window_secs: opt(c.settleWindowSecs),
        void_grace_secs: opt(c.voidGraceSecs),
        min_bet: c.minBet === undefined ? null : bn(c.minBet),
        paused: opt(c.paused),
        unique_price: opt(c.uniquePrice),
      },
    },
    { admin: args.admin, config: configPda() },
  );
}

// ------------------------------------------------------------------ slugs

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** 8 random base58 chars (rejection-sampled, no modulo bias). */
export function generateSlug(length = 8): string {
  let out = "";
  const limit = 256 - (256 % BASE58.length);
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (b < limit && out.length < length) out += BASE58[b % BASE58.length];
    }
  }
  return out;
}
