import type { AccountInfo, Connection, Keypair } from "@solana/web3.js";
import {
  decodePriceUpdateV2,
  fetchAllBattles,
  fetchConfig,
  getChainTime,
  KeeperError,
  parseFadeError,
  PYTH_RECEIVER_PROGRAM_ID,
  settleBattle,
  sponsoredPriceFeedPda,
  type BattleAccount,
  type ConfigAccount,
  type SettleMode,
} from "@fade/sdk";
import { HttpError } from "./errors";
import { describeError } from "./http";
import { hermesConfig } from "./pyth";
import { keeperKeypair, rpcFailed, solanaConnection } from "./solana";
import { adminDb, loadBattles, syncBattle } from "./sync";

export type SettleStatus = "settled" | "voided" | "waiting" | "skipped" | "error";

export interface SettleResult {
  slug: string;
  status: SettleStatus;
  mode?: SettleMode;
  signatures?: string[];
  reason?: string;
  /** false when the chain changed but Supabase could not be updated (the next sync fixes it). */
  synced?: boolean;
}

interface KeeperCtx {
  conn: Connection;
  keeper: Keypair;
  config: ConfigAccount;
  hermes: { endpoint: string; apiKey: string } | null;
}

export async function keeperContext(): Promise<KeeperCtx> {
  const conn = solanaConnection();
  const keeper = keeperKeypair();
  const config = await fetchConfig(conn).catch(rpcFailed);
  if (!config) throw new HttpError(503, "FADE config not found on this cluster");
  return { conn, keeper, config, hermes: hermesConfig() };
}

const MAX_SETTLES = 10;
const SWEEP_BUDGET_MS = 40_000; // pg_net waits 55s; stop starting new settlements after this
const inflight = new Set<string>();

async function sponsoredAccounts(conn: Connection, battles: BattleAccount[]) {
  const feeds = [...new Set(battles.map((b) => b.feedId))];
  const infos = feeds.length
    ? await conn.getMultipleAccountsInfo(feeds.map((f) => sponsoredPriceFeedPda(f, 0)), "confirmed")
    : [];
  return new Map(feeds.map((f, i) => [f, infos[i] ?? null]));
}

/**
 * settleBattle sleeps in a loop while the sponsored feed is fresh but hasn't published past expiry.
 * We skip those instead (status "waiting"); the next run, a minute later, settles them.
 */
function waitingForPrice(b: BattleAccount, chainNow: number, info: AccountInfo<Buffer> | null) {
  const zero = BigInt(0);
  if (b.ridePool === zero || b.fadePool === zero || chainNow >= b.expiryTs + b.voidGraceSecs) return false;
  const pu = info?.owner.equals(PYTH_RECEIVER_PROGRAM_ID) ? decodePriceUpdateV2(info.data) : null;
  if (!pu || pu.feedId !== b.feedId || pu.verification !== "full") return false; // the SDK goes to Hermes
  if (pu.publishTime >= b.expiryTs) return false; // settles now (or Hermes when past the window)
  return Math.floor(Date.now() / 1000) - pu.publishTime <= 600; // fresh feed: the SDK would wait for the next push
}

async function settleOne(
  ctx: KeeperCtx,
  b: BattleAccount,
  chainNow: number,
  sponsored: AccountInfo<Buffer> | null,
): Promise<SettleResult> {
  const slug = b.slug;
  if (b.status !== "open") return withSync({ slug, status: "skipped", reason: `already ${b.status}` }, ctx);
  if (chainNow < b.expiryTs) return { slug, status: "waiting", reason: `expires in ${b.expiryTs - chainNow}s` };
  if (!(b.uniquePrice && ctx.hermes) && waitingForPrice(b, chainNow, sponsored)) {
    return { slug, status: "waiting", reason: "waiting for the first Pyth price after expiry" };
  }
  if (inflight.has(slug)) return { slug, status: "waiting", reason: "settlement in progress" };

  inflight.add(slug);
  try {
    const r = await settleBattle({ connection: ctx.conn, payer: ctx.keeper, slug, hermes: ctx.hermes ?? undefined });
    return withSync({ slug, status: r.mode === "void" ? "voided" : "settled", mode: r.mode, signatures: r.signatures }, ctx);
  } catch (e) {
    if (e instanceof KeeperError) {
      if (e.code === "NOT_OPEN") return withSync({ slug, status: "skipped", reason: "already settled" }, ctx);
      if (e.code === "NOT_EXPIRED") return { slug, status: "waiting", reason: e.message };
      if (e.code === "NO_PRICE") return { slug, status: "waiting", reason: "no Pyth price for the window yet" };
      console.error(`[keeper] ${slug} ${e.code}: ${describeError(e)}`);
      const reason = e.code === "RECEIVER_IMPORT" ? "Hermes settlement unavailable on this server" : describeError(e).slice(0, 200);
      return { slug, status: "error", reason };
    }
    console.error(`[keeper] ${slug}: ${describeError(e)}`);
    return { slug, status: "error", reason: parseFadeError(e)?.name ?? "settle transaction failed" };
  } finally {
    inflight.delete(slug);
  }
}

async function withSync(r: SettleResult, ctx: KeeperCtx): Promise<SettleResult> {
  try {
    await syncBattle(r.slug, { conn: ctx.conn });
    return { ...r, synced: true };
  } catch (e) {
    console.error(`[keeper] sync ${r.slug}: ${describeError(e)}`);
    return { ...r, synced: false };
  }
}

/** One battle (POST {slug}). */
export async function settleSlug(ctx: KeeperCtx, slug: string): Promise<SettleResult> {
  const [battles, chainNow] = await Promise.all([loadBattles(ctx.conn, [slug]), getChainTime(ctx.conn)]).catch(rpcFailed);
  const b = battles.get(slug);
  if (!b) throw new HttpError(404, "battle not found");
  const sponsored = await sponsoredAccounts(ctx.conn, [b]).catch(rpcFailed);
  return settleOne(ctx, b, chainNow, sponsored.get(b.feedId) ?? null);
}

/**
 * Cron sweep: expired open battles from the chain (authoritative, catches battles never synced)
 * plus Supabase rows still marked open (fallback, and stale rows get re-synced). Oldest expiry
 * first, at most MAX_SETTLES, sequential.
 */
export async function sweep(ctx: KeeperCtx): Promise<SettleResult[]> {
  const started = Date.now();
  const chainNow = await getChainTime(ctx.conn).catch(rpcFailed);

  const [chainOpen, dbOpen] = await Promise.all([
    fetchAllBattles(ctx.conn, { status: "open" }).catch((e: unknown) => {
      console.warn(`[keeper] fetchAllBattles failed: ${describeError(e)}`);
      return null;
    }),
    dbExpiredOpen().catch((e: unknown) => {
      console.warn(`[keeper] supabase candidates failed: ${describeError(e)}`);
      return null;
    }),
  ]);
  if (!chainOpen && !dbOpen) throw new HttpError(502, "could not list battles");

  const bySlug = new Map<string, BattleAccount>();
  for (const b of chainOpen ?? []) if (b.expiryTs <= chainNow) bySlug.set(b.slug, b);
  // Supabase-only slugs: load them (they may be final onchain already, and get re-synced as "skipped").
  const missing = (dbOpen ?? []).filter((s) => !bySlug.has(s));
  if (missing.length) for (const [s, b] of await loadBattles(ctx.conn, missing).catch(rpcFailed)) bySlug.set(s, b);

  const queue = [...bySlug.values()].sort((a, b) => a.expiryTs - b.expiryTs).slice(0, MAX_SETTLES * 2);
  const sponsored = await sponsoredAccounts(ctx.conn, queue).catch(rpcFailed);
  const results: SettleResult[] = [];
  let settles = 0;
  for (const b of queue) {
    if (Date.now() - started > SWEEP_BUDGET_MS || settles >= MAX_SETTLES) {
      results.push({ slug: b.slug, status: "waiting", reason: "deferred to the next run" });
      continue;
    }
    const r = await settleOne(ctx, b, chainNow, sponsored.get(b.feedId) ?? null);
    if (r.status === "settled" || r.status === "voided" || r.status === "error") settles++;
    results.push(r);
  }
  return results;
}

async function dbExpiredOpen(): Promise<string[]> {
  const { data, error } = await adminDb()
    .from("battles")
    .select("slug")
    .eq("status", "open")
    .lte("expiry_at", new Date().toISOString())
    .order("expiry_at", { ascending: true })
    .limit(MAX_SETTLES * 2);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.slug as string);
}
