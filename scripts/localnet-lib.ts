// Shared by the localnet scripts: the localnet guard, the persisted test wallets, the fictional KOL battles
// (also seeded on devnet by scripts/seed-devnet.ts), and the Supabase mirror.
// The mirror writes the same battles / bets / positions rows as the web's backend sync
// (apps/web/src/lib/server/sync.ts) through PostgREST, with the service role key from
// apps/web/.env.local (or the environment). Keys are never printed.
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { Keypair } from "@solana/web3.js";
import {
  ASSETS,
  FEEDS,
  USDC_DECIMALS,
  priceToNumber,
  type Asset,
  type BattleAccount,
  type Direction,
  type PositionAccount,
  type Side,
} from "../packages/sdk/src/index";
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

// ------------------------------------------------------------------ fictional KOL battles

export interface KolSpec {
  asset: Asset;
  direction: Direction;
  /** Target = live price x (1 + move), 4 significant digits. */
  move: number;
  /** Localnet timer, and its wording in the call. */
  secs: number;
  when: string;
  kol: string;
  reason: string;
  /** Localnet: bettor index (0-3) that creates the battle, and its seed bet. */
  creator: number;
  seed: [Side, number];
  bets: [number, Side, number][];
}

// Fictional KOL handles (no real accounts intended). The 4-minute ETH battle is the one to settle first on localnet.
export const KOL_SPECS: KolSpec[] = [
  { asset: "ETH", direction: "above", move: 0, secs: 240, when: "in 4 minutes", kol: "quartzwhale_77", reason: "Bids keep stepping up.",
    creator: 0, seed: ["ride", 50], bets: [[1, "fade", 120], [2, "ride", 35], [3, "fade", 600]] },
  { asset: "BTC", direction: "above", move: 0.003, secs: 45 * 60, when: "within the hour", kol: "deltafennec", reason: "Shorts are crowded.",
    creator: 1, seed: ["ride", 100], bets: [[0, "fade", 250], [2, "ride", 750], [3, "fade", 40]] },
  { asset: "SOL", direction: "above", move: 0.01, secs: 2 * 3600, when: "in 2 hours", kol: "moth_on_chart", reason: "Onchain volume is back.",
    creator: 2, seed: ["ride", 60], bets: [[3, "ride", 90], [0, "fade", 1200], [1, "fade", 30]] },
  { asset: "HYPE", direction: "above", move: 0.025, secs: 6 * 3600, when: "in 6 hours", kol: "basaltbull_9", reason: "Buybacks soak up every dip.",
    creator: 3, seed: ["ride", 75], bets: [[0, "ride", 20], [1, "fade", 55], [2, "fade", 15]] },
  { asset: "DOGE", direction: "below", move: -0.02, secs: 12 * 3600, when: "in 12 hours", kol: "nimbuspleb", reason: "The breakout failed twice.",
    creator: 0, seed: ["ride", 40], bets: [[1, "ride", 500], [2, "fade", 80], [3, "fade", 25]] },
  { asset: "BTC", direction: "below", move: -0.015, secs: 24 * 3600, when: "by this time tomorrow", kol: "orbit_otter_x", reason: "Funding is too hot to hold.",
    creator: 1, seed: ["ride", 30], bets: [[2, "fade", 45], [3, "ride", 65], [0, "fade", 10]] },
];

export const kolTarget = (spot: number, move: number) => Number((spot * (1 + move)).toPrecision(4));

export const fmtTarget = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 8 });

/** The row's handle + call: "SOL over $69.18 in 2 hours. Onchain volume is back." (`when` matches the timer). */
export function kolMeta(spec: KolSpec, target: number, when: string): BattleMeta {
  return {
    kol_handle: spec.kol,
    call_text: `${spec.asset} ${spec.direction === "above" ? "over" : "under"} $${fmtTarget(target)} ${when}. ${spec.reason}`,
  };
}

/** Latest Hermes price per asset (the key is sent as a Bearer token, never printed). */
export async function hermesSpot(hermes: { endpoint: string; apiKey: string }): Promise<Record<Asset, number>> {
  const ids = ASSETS.map((a) => `ids[]=${FEEDS[a].feedId}`).join("&");
  const res = await fetch(`${hermes.endpoint.replace(/\/+$/, "")}/v2/updates/price/latest?${ids}&parsed=true`, {
    headers: { Authorization: `Bearer ${hermes.apiKey}` },
  });
  if (!res.ok) throw new Error(`Hermes ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { parsed?: { id: string; price: { price: string; expo: number } }[] };
  const out = {} as Record<Asset, number>;
  for (const a of ASSETS) {
    const p = body.parsed?.find((x) => `0x${x.id.replace(/^0x/, "").toLowerCase()}` === FEEDS[a].feedId);
    if (!p) throw new Error(`Hermes returned no ${a} price`);
    out[a] = priceToNumber(BigInt(p.price.price), p.price.expo);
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
