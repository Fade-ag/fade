// Shared by the localnet scripts: the localnet guard, the persisted test wallets, and the Supabase mirror.
// The mirror writes the same battles / bets / positions rows as the web's backend sync
// (apps/web/src/lib/server/sync.ts) through PostgREST, with the service role key from
// apps/web/.env.local (or the environment). Keys are never printed.
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { Keypair } from "@solana/web3.js";
import { USDC_DECIMALS, type BattleAccount, type PositionAccount, type Side } from "../packages/sdk/src/index";
import { CLUSTER, RPC_URL, keyPath, loadKeypairFile, webEnvLocal } from "./common";

/** Refuses to run against anything but a validator on this machine. */
export function assertLocalnet(): void {
  const host = new URL(RPC_URL).hostname;
  if (CLUSTER !== "localnet" || !["127.0.0.1", "localhost"].includes(host)) {
    throw new Error(`localnet only: run with FADE_CLUSTER=localnet (cluster ${CLUSTER}, RPC host ${host})`);
  }
}

const BETTORS = 4;

/** Test wallets .keys/localnet-bettor-{1..4}.json (created once, chmod 600, kept so later runs can claim). */
export function localBettors(create = false): Keypair[] {
  const out: Keypair[] = [];
  for (let i = 1; i <= BETTORS; i++) {
    const path = keyPath(`localnet-bettor-${i}`);
    if (existsSync(path)) {
      out.push(loadKeypairFile(path));
    } else if (create) {
      const kp = Keypair.generate();
      writeFileSync(path, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
      chmodSync(path, 0o600);
      out.push(kp);
    }
  }
  return out;
}

// ------------------------------------------------------------------ Supabase mirror

export interface Db {
  url: string;
  key: string;
}

/**
 * KOL handle + call, as /api/battles/meta writes them for {handle, callText} (unverified). A rolling house
 * market (scripts/rolling-markets.ts) has no handle, its title as the call, and battle_type ROLLING.
 */
export interface BattleMeta {
  kol_handle: string | null;
  call_text: string;
  battle_type?: "KOL" | "ROLLING";
}

export interface BetRowInsert {
  signature: string;
  battle_slug: string;
  wallet: string;
  side: Side;
  amount: string;
  created_at: string;
}

/** Service-role Supabase from the environment, else apps/web/.env.local. null when not configured. */
export function supabaseDb(): Db | null {
  const vars = webEnvLocal();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || vars.get("NEXT_PUBLIC_SUPABASE_URL");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || vars.get("SUPABASE_SERVICE_ROLE_KEY");
  return url && key ? { url: url.replace(/\/+$/, ""), key } : null;
}

async function rest(db: Db, method: string, path: string, body?: unknown, prefer?: string): Promise<unknown> {
  const res = await fetch(`${db.url}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: db.key,
      Authorization: `Bearer ${db.key}`,
      "Content-Type": "application/json",
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`supabase ${method} ${path.split("?")[0]}: ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

/** Marks a wallet as the house (seed bets): the app keeps it off the tape, bet alerts and leaderboard. */
export async function upsertHouseWallet(db: Db, wallet: string, label = "rolling seeder"): Promise<void> {
  await rest(db, "POST", "house_wallets?on_conflict=wallet", [{ wallet, label }], "resolution=merge-duplicates,return=minimal");
}

/** GET rows through PostgREST, e.g. `battles?slug=in.(a,b)&select=slug,battle_type`. */
export async function getRows<T>(db: Db, path: string): Promise<T[]> {
  return ((await rest(db, "GET", path)) as T[] | null) ?? [];
}

/** mantissa x 10^expo as an exact decimal string (the web's decimalString). */
export function decimalString(mantissa: bigint, expo: number): string {
  const neg = mantissa < BigInt(0);
  let digits = (neg ? -mantissa : mantissa).toString();
  let s: string;
  if (expo >= 0) {
    s = digits + "0".repeat(expo);
  } else {
    const k = -expo;
    if (digits.length <= k) digits = "0".repeat(k - digits.length + 1) + digits;
    s = `${digits.slice(0, digits.length - k)}.${digits.slice(digits.length - k)}`;
  }
  return neg ? `-${s}` : s;
}

export const usdcString = (v: bigint) => decimalString(v, -USDC_DECIMALS);
const iso = (unixSecs: number) => new Date(unixSecs * 1000).toISOString();

/** The chain-owned battle columns, mapped exactly as the web's battleChainFields. */
function battleChainFields(b: BattleAccount, knownSettledAt: string | null) {
  if (!b.asset) throw new Error(`battle ${b.slug} uses a price feed FADE doesn't list`);
  const settledAt =
    b.status === "open"
      ? null
      : (knownSettledAt ??
        (b.status === "settled" && b.settlePublishTime > 0 ? iso(b.settlePublishTime) : new Date().toISOString()));
  return {
    slug: b.slug,
    address: b.address.toBase58(),
    creator: b.creator.toBase58(),
    asset: b.asset,
    feed_id: b.feedId.replace(/^0x/, ""),
    direction: b.direction,
    target_price: decimalString(b.targetPrice, b.targetExpo),
    created_at: iso(b.createdTs),
    close_at: iso(b.closeTs),
    expiry_at: iso(b.expiryTs),
    ride_pool: usdcString(b.ridePool),
    fade_pool: usdcString(b.fadePool),
    ride_count: b.rideCount,
    fade_count: b.fadeCount,
    status: b.status,
    outcome: b.outcome,
    settle_price: b.status === "settled" ? decimalString(b.settlePrice, b.settleExpo) : null,
    settled_at: settledAt,
    protocol_fee: usdcString(b.protocolFee),
    kol_fee: usdcString(b.kolFee),
    kol_fee_claimed: b.kolFeeClaimed,
    kol_wallet: b.kolWallet?.toBase58() ?? null,
  };
}

/** Upserts the battle row from the chain; `meta` adds the KOL handle + call (first write). */
export async function upsertBattle(db: Db, b: BattleAccount, meta?: BattleMeta): Promise<void> {
  const known = (await rest(db, "GET", `battles?slug=eq.${b.slug}&select=settled_at`)) as { settled_at: string | null }[];
  const row = {
    ...battleChainFields(b, known[0]?.settled_at ?? null),
    ...(meta ? { ...meta, kol_name: null, kol_avatar_url: null, kol_verified: false } : {}),
  };
  await rest(db, "POST", "battles?on_conflict=slug", row, "resolution=merge-duplicates,return=minimal");
}

/** One row per (signature, battle, wallet), as the sync records BetPlaced. Duplicates are ignored. */
export async function insertBets(db: Db, rows: BetRowInsert[]): Promise<void> {
  if (!rows.length) return;
  await rest(db, "POST", "bets?on_conflict=signature,battle_slug,wallet", rows, "resolution=ignore-duplicates,return=minimal");
}

export async function upsertPositions(db: Db, slug: string, positions: PositionAccount[]): Promise<void> {
  if (!positions.length) return;
  const rows = positions.map((p) => ({
    battle_slug: slug,
    wallet: p.user.toBase58(),
    ride_amount: usdcString(p.rideAmount),
    fade_amount: usdcString(p.fadeAmount),
    claimed: p.claimed,
  }));
  await rest(db, "POST", "positions?on_conflict=battle_slug,wallet", rows, "resolution=merge-duplicates,return=minimal");
}

/** Claiming closes the position account; the sync then marks the row claimed. */
export async function markClaimed(db: Db, slug: string, wallet: string): Promise<void> {
  await rest(db, "PATCH", `positions?battle_slug=eq.${slug}&wallet=eq.${wallet}`, { claimed: true }, "return=minimal");
}
