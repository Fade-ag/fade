import { EventParser } from "@coral-xyz/anchor";
import { PublicKey, type Connection } from "@solana/web3.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  battlePda,
  coder,
  decodeBattle,
  FADE_PROGRAM_ID,
  fetchBattle,
  fetchPosition,
  USDC_DECIMALS,
  type BattleAccount,
} from "@fade/sdk";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { BattleRow, SideName } from "@/lib/types";
import { hasSupabaseAdmin } from "./env";
import { HttpError } from "./errors";
import { describeError } from "./http";
import { decimalString } from "./pyth";
import { rpcFailed, solanaConnection } from "./solana";

/** Chain -> Supabase. The chain is the source of truth; these upserts are idempotent. */

export function adminDb(): SupabaseClient {
  if (!hasSupabaseAdmin()) throw new HttpError(503, "database is not configured");
  return supabaseAdmin();
}

export function dbError(what: string, error: { message: string }): HttpError {
  console.error(`[sync] ${what}: ${describeError(error.message)}`);
  return new HttpError(502, "database error");
}

const usdc = (v: bigint) => decimalString(v, -USDC_DECIMALS);
const iso = (unixSecs: number) => new Date(unixSecs * 1000).toISOString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The chain-owned columns of a battles row. Leaves out `pot` (generated), the KOL/call
 * metadata (written once by /api/battles/meta) and `updated_at` (trigger).
 */
export function battleChainFields(b: BattleAccount, knownSettledAt: string | null) {
  if (!b.asset) throw new HttpError(422, `battle ${b.slug} uses a price feed FADE doesn't list`);
  const final = b.status !== "open";
  const settledAt = !final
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
    ride_pool: usdc(b.ridePool),
    fade_pool: usdc(b.fadePool),
    ride_count: b.rideCount,
    fade_count: b.fadeCount,
    status: b.status,
    outcome: b.outcome,
    settle_price: b.status === "settled" ? decimalString(b.settlePrice, b.settleExpo) : null,
    settled_at: settledAt,
    protocol_fee: usdc(b.protocolFee),
    kol_fee: usdc(b.kolFee),
    kol_fee_claimed: b.kolFeeClaimed,
    kol_wallet: b.kolWallet?.toBase58() ?? null,
  };
}

/** Battles by slug in batched getMultipleAccountsInfo calls; missing slugs are left out. */
export async function loadBattles(conn: Connection, slugs: string[]): Promise<Map<string, BattleAccount>> {
  const out = new Map<string, BattleAccount>();
  for (let i = 0; i < slugs.length; i += 100) {
    const chunk = slugs.slice(i, i + 100);
    const keys = chunk.map((s) => battlePda(s));
    const infos = await conn.getMultipleAccountsInfo(keys, "confirmed");
    infos.forEach((info, j) => {
      if (info?.owner.equals(FADE_PROGRAM_ID)) out.set(chunk[j]!, decodeBattle(keys[j]!, info.data));
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// BetPlaced events (emit! -> "Program data:" logs)
// ---------------------------------------------------------------------------

export interface BetEvent {
  battle: string;
  user: string;
  side: SideName;
  amount: bigint;
}

let parser: EventParser | null = null;

export function parseBetEvents(logs: readonly string[]): BetEvent[] {
  parser ??= new EventParser(FADE_PROGRAM_ID, coder);
  const out: BetEvent[] = [];
  for (const ev of parser.parseLogs([...logs])) {
    if (ev.name !== "BetPlaced") continue;
    const d = ev.data as { battle: PublicKey; user: PublicKey; side: number; amount: { toString(): string } };
    const side: SideName | null = d.side === 1 ? "ride" : d.side === 2 ? "fade" : null;
    if (!side) continue;
    out.push({ battle: d.battle.toBase58(), user: d.user.toBase58(), side, amount: BigInt(d.amount.toString()) });
  }
  return out;
}

interface BetInsert {
  signature: string;
  battle_slug: string;
  wallet: string;
  side: SideName;
  amount: string;
  created_at: string;
}

/** Bets for `battle` in a confirmed transaction; null while the RPC can't see it yet. One row per wallet. */
async function betsFromSignature(conn: Connection, signature: string, battle: BattleAccount): Promise<BetInsert[] | null> {
  let tx = null;
  for (let i = 0; i < 4 && !tx; i++) {
    if (i) await sleep(500 * i);
    tx = await conn.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  }
  if (!tx) return null;
  if (tx.meta?.err) return [];
  const createdAt = tx.blockTime ? iso(tx.blockTime) : new Date().toISOString();
  const target = battle.address.toBase58();
  // The bets pk is (signature, battle, wallet): sum per wallet + side, keep the bigger side if a tx had both.
  const byWallet = new Map<string, { ride: bigint; fade: bigint }>();
  for (const e of parseBetEvents(tx.meta?.logMessages ?? [])) {
    if (e.battle !== target) continue;
    const acc = byWallet.get(e.user) ?? { ride: BigInt(0), fade: BigInt(0) };
    acc[e.side] += e.amount;
    byWallet.set(e.user, acc);
  }
  return [...byWallet].map(([wallet, { ride, fade }]) => ({
    signature,
    battle_slug: battle.slug,
    wallet,
    side: ride >= fade ? "ride" : "fade",
    amount: usdc(ride >= fade ? ride : fade),
    created_at: createdAt,
  }));
}

async function syncPosition(db: SupabaseClient, conn: Connection, b: BattleAccount, wallet: PublicKey) {
  const pos = await fetchPosition(conn, b.address, wallet);
  if (pos) {
    const { error } = await db.from("positions").upsert(
      {
        battle_slug: b.slug,
        wallet: wallet.toBase58(),
        ride_amount: usdc(pos.rideAmount),
        fade_amount: usdc(pos.fadeAmount),
        claimed: pos.claimed,
      },
      { onConflict: "battle_slug,wallet" },
    );
    if (error) throw dbError("upsert position", error);
  } else if (b.status !== "open") {
    // Claiming closes the position account, so a known row on a final battle means it was claimed.
    const { error } = await db
      .from("positions")
      .update({ claimed: true })
      .eq("battle_slug", b.slug)
      .eq("wallet", wallet.toBase58());
    if (error) throw dbError("mark position claimed", error);
  }
}

export interface SyncOptions {
  /** Also sync this wallet's position. */
  wallet?: string;
  /** Also record the bets in this transaction (and sync each bettor's position). */
  signature?: string;
  conn?: Connection;
}

/** Reads the battle from the chain and upserts it (+ position, + bets from a tx). 404 when it isn't onchain. */
export async function syncBattle(slug: string, opts: SyncOptions = {}): Promise<BattleRow> {
  const db = adminDb();
  const conn = opts.conn ?? solanaConnection();
  const [chain, known] = await Promise.all([
    fetchBattle(conn, slug).catch(rpcFailed),
    db.from("battles").select("settled_at").eq("slug", slug).maybeSingle(),
  ]);
  if (known.error) throw dbError("read battle", known.error);
  if (!chain) throw new HttpError(404, "battle not found");

  const fields = battleChainFields(chain, (known.data?.settled_at as string | null | undefined) ?? null);
  const { data: row, error } = await db.from("battles").upsert(fields, { onConflict: "slug" }).select("*").single();
  if (error) throw dbError("upsert battle", error);

  const wallets = new Set<string>(opts.wallet ? [opts.wallet] : []);
  if (opts.signature) {
    const bets = await betsFromSignature(conn, opts.signature, chain).catch(rpcFailed);
    if (bets?.length) {
      const { error: betErr } = await db
        .from("bets")
        .upsert(bets, { onConflict: "signature,battle_slug,wallet", ignoreDuplicates: true });
      if (betErr) throw dbError("insert bets", betErr);
      for (const b of bets) wallets.add(b.wallet);
    }
  }
  await Promise.all([...wallets].map((w) => syncPosition(db, conn, chain, new PublicKey(w)).catch(rpcFailed)));
  return row as BattleRow;
}
