import { createHash } from "node:crypto";
import { PublicKey, type Connection } from "@solana/web3.js";
// Only the `address` subpath: the package root pulls @pythnetwork/solana-utils -> jito-ts, whose
// nested @solana/web3.js 1.77 can't resolve rpc-websockets 9 and breaks the Turbopack build.
import { DEFAULT_PUSH_ORACLE_PROGRAM_ID } from "@pythnetwork/pyth-solana-receiver/address";
import type { Asset, PriceTick } from "@/lib/types";
import { env } from "./env";

/** Pyth Core feed ids (lowercase hex, no 0x). Checked against Hermes /v2/price_feeds on 2026-12-03. */
export const FEED_IDS: Record<Asset, string> = {
  BTC: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
  ETH: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
  SOL: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  HYPE: "4279e31cc369bbcc2faf022b382b080e32a8e689ff20fbc530d2a603eb6cd98b",
  DOGE: "dcef50dd0a4cd2dcc17e45df1676dcb336a11a61c69df7a0299b0150c672d25c",
};

export const ASSETS = Object.keys(FEED_IDS) as Asset[];

export function isAsset(x: string): x is Asset {
  return Object.hasOwn(FEED_IDS, x);
}

/** Any feed id form (0x-hex, hex, bytes) -> lowercase hex without 0x. */
export function normalizeFeedId(id: string | Uint8Array | readonly number[]): string {
  if (typeof id === "string") return id.trim().toLowerCase().replace(/^0x/, "");
  return Buffer.from(id as Uint8Array).toString("hex");
}

export function assetForFeedId(id: string | Uint8Array | readonly number[]): Asset | null {
  const hex = normalizeFeedId(id);
  return ASSETS.find((a) => FEED_IDS[a] === hex) ?? null;
}

/** Exact decimal string for mantissa * 10^expo (for Postgres numeric columns), e.g. (18405500000n, -6) -> "18405.500000". */
export function decimalString(mantissa: bigint, expo: number): string {
  const neg = mantissa < BigInt(0);
  let digits = (neg ? -mantissa : mantissa).toString();
  let s: string;
  if (expo >= 0) s = digits + "0".repeat(expo);
  else {
    const k = -expo;
    if (digits.length <= k) digits = "0".repeat(k - digits.length + 1) + digits;
    s = `${digits.slice(0, digits.length - k)}.${digits.slice(digits.length - k)}`;
  }
  return neg ? `-${s}` : s;
}

/** bigint mantissa * 10^expo as a JS number without float noise (e.g. 1586.71203101, not ...0001). */
export function scaled(mantissa: bigint, expo: number): number {
  return Number(decimalString(mantissa, expo));
}

// ---------------------------------------------------------------------------
// Hermes (needs an API key since the 2026-08-26 Pyth Core upgrade)
// ---------------------------------------------------------------------------

export const DEFAULT_HERMES_URL = "https://pyth.dourolabs.app/hermes";

/** `{endpoint, apiKey}` when PYTH_API_KEY is set, else null (Hermes answers 401 without a key). */
export function hermesConfig(): { endpoint: string; apiKey: string } | null {
  const apiKey = env("PYTH_API_KEY");
  if (!apiKey) return null;
  return { endpoint: (env("PYTH_HERMES_URL") ?? DEFAULT_HERMES_URL).replace(/\/+$/, ""), apiKey };
}

interface HermesParsed {
  id: string;
  price: { price: string; conf: string; expo: number; publish_time: number };
}

/** GET /v2/updates/price/latest?ids[]=…&parsed=true with `Authorization: Bearer <key>`. */
export async function fetchHermesPrices(
  assets: readonly Asset[],
  cfg: { endpoint: string; apiKey: string },
  timeoutMs = 3_000,
): Promise<Partial<Record<Asset, PriceTick>>> {
  const qs = new URLSearchParams();
  for (const a of assets) qs.append("ids[]", FEED_IDS[a]);
  qs.set("parsed", "true");
  qs.set("encoding", "hex");
  const res = await fetch(`${cfg.endpoint}/v2/updates/price/latest?${qs}`, {
    headers: { Authorization: `Bearer ${cfg.apiKey}`, Accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`hermes ${res.status}`);
  const body = (await res.json()) as { parsed?: HermesParsed[] };
  const out: Partial<Record<Asset, PriceTick>> = {};
  for (const p of body.parsed ?? []) {
    const asset = assetForFeedId(p.id);
    if (!asset || !p.price) continue;
    out[asset] = {
      price: scaled(BigInt(p.price.price), p.price.expo),
      conf: scaled(BigInt(p.price.conf), p.price.expo),
      publishTime: p.price.publish_time,
    };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Onchain fallback: Pyth's sponsored PriceUpdateV2 feed accounts (push oracle, shard 0)
// ---------------------------------------------------------------------------

/** Same derivation as getPriceFeedAccountForProgram: seeds [shard u16 LE, feed id]. */
export function priceFeedAccount(feedIdHex: string, shard = 0): PublicKey {
  const shardBuf = Buffer.alloc(2);
  shardBuf.writeUInt16LE(shard, 0);
  return PublicKey.findProgramAddressSync(
    [shardBuf, Buffer.from(normalizeFeedId(feedIdHex), "hex")],
    DEFAULT_PUSH_ORACLE_PROGRAM_ID,
  )[0];
}

const PRICE_UPDATE_V2_DISCRIMINATOR = createHash("sha256").update("account:PriceUpdateV2").digest().subarray(0, 8);

export interface PriceUpdateV2 {
  feedId: string;
  fullyVerified: boolean;
  price: bigint;
  conf: bigint;
  exponent: number;
  publishTime: number;
  postedSlot: bigint;
}

/**
 * Borsh layout from the receiver IDL (`priceUpdateV2`): discriminator(8) write_authority(32)
 * verification_level(enum: 0 Partial{u8} | 1 Full) PriceFeedMessage{feed_id[32] price i64 conf u64
 * exponent i32 publish_time i64 prev_publish_time i64 ema_price i64 ema_conf u64} posted_slot u64.
 */
export function decodePriceUpdateV2(data: Buffer): PriceUpdateV2 | null {
  if (data.length < 8 + 32 + 1 || !data.subarray(0, 8).equals(PRICE_UPDATE_V2_DISCRIMINATOR)) return null;
  let o = 8 + 32;
  const tag = data[o];
  if (tag !== 0 && tag !== 1) return null;
  o += tag === 0 ? 2 : 1;
  if (data.length < o + 32 + 8 + 8 + 4 + 8 + 8 + 8 + 8 + 8) return null;
  const feedId = data.subarray(o, o + 32).toString("hex");
  o += 32;
  const price = data.readBigInt64LE(o);
  o += 8;
  const conf = data.readBigUInt64LE(o);
  o += 8;
  const exponent = data.readInt32LE(o);
  o += 4;
  const publishTime = Number(data.readBigInt64LE(o));
  o += 8 + 8 + 8 + 8; // publish_time read; skip prev_publish_time, ema_price, ema_conf
  const postedSlot = data.readBigUInt64LE(o);
  return { feedId, fullyVerified: tag === 1, price, conf, exponent, publishTime, postedSlot };
}

export async function fetchOnchainPrices(
  conn: Connection,
  assets: readonly Asset[],
): Promise<Partial<Record<Asset, PriceTick>>> {
  const keys = assets.map((a) => priceFeedAccount(FEED_IDS[a]));
  const infos = await conn.getMultipleAccountsInfo(keys, "confirmed");
  const out: Partial<Record<Asset, PriceTick>> = {};
  assets.forEach((asset, i) => {
    const info = infos[i];
    const u = info ? decodePriceUpdateV2(info.data) : null;
    if (!u || u.feedId !== FEED_IDS[asset]) return;
    out[asset] = { price: scaled(u.price, u.exponent), conf: scaled(u.conf, u.exponent), publishTime: u.publishTime };
  });
  return out;
}
