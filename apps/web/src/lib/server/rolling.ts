import { LAMPORTS_PER_SOL, type Connection } from "@solana/web3.js";
import {
  buildCreateBattleIxs,
  etClock,
  fetchAllBattles,
  fetchBattle,
  generateSlug,
  getChainTime,
  isRollingTest,
  MAINNET_GENESIS_HASH,
  parseFadeError,
  priceToNumber,
  ROLLING_ASSETS,
  ROLLING_MAX_PRICE_AGE_SECS,
  rollingTarget,
  rollingTitle,
  rollingWindow,
  type BattleAccount,
  type RollingAsset,
} from "@fade/sdk";
import { env } from "./env";
import { HttpError } from "./errors";
import { describeError } from "./http";
import { keeperContext } from "./keeper";
import { getPrices, type PriceSource, type PricesResult } from "./prices";
import { rpcFailed, sendIxs } from "./solana";
import { adminDb, battleChainFields, dbError } from "./sync";

/**
 * 1H BLITZ for /api/cron/rolling: per asset, when none of the keeper's hourly battles still takes bets, create
 * the next one with the rules scripts/rolling-markets.ts uses in hourly mode (packages/sdk/src/rolling.ts),
 * signed by KEEPER_SECRET_KEY, and upsert its row as ROLLING. "Ours" = battles the keeper created, as in the
 * script. No house seeding, no claims.
 */

/** pg_cron runs every 5 min: spawn once the open battle locks before the next run (+1 min of clock slack), so there is no gap. */
const SPAWN_AHEAD_SECS = 6 * 60;
/** Under this the keeper keeps its SOL for settle fees (~2,000 at 5,000 lamports) and creates nothing. A battle
 * locks ~0.0018 SOL of devnet rent (battle account + vault), so 72 a day is ~0.13 SOL. */
const MIN_KEEPER_SOL = 0.01;
/** pg_net waits 55 s: creates must confirm inside this. */
const BUDGET_MS = 45_000;
/** Don't start a create with less budget left than this. */
const MIN_CREATE_MS = 10_000;

export interface RollingCreated {
  asset: RollingAsset;
  slug: string;
  title: string;
  closeAt: string;
  expiryAt: string;
  priceSource: PriceSource;
  signature: string;
  /** false when the Supabase row could not be written; the next run writes it. */
  synced: boolean;
}

export interface RollingResult {
  created: RollingCreated[];
  skipped: { asset: RollingAsset; reason: string }[];
  /** Open keeper battles whose row was missing or not ROLLING, written this run. */
  mirrored: string[];
}

type Ctx = Awaited<ReturnType<typeof keeperContext>>;

let inflight: Promise<RollingResult> | null = null;

/** One pass; concurrent calls on this instance share it. */
export function rollingPass(): Promise<RollingResult> {
  inflight ??= pass().finally(() => {
    inflight = null;
  });
  return inflight;
}

async function pass(): Promise<RollingResult> {
  const started = Date.now();
  const cluster = env("NEXT_PUBLIC_SOLANA_CLUSTER");
  if (cluster === "mainnet" || cluster === "mainnet-beta") throw new HttpError(403, "rolling markets never run on mainnet");
  const ctx = await keeperContext();
  const { conn, keeper } = ctx;
  if ((await conn.getGenesisHash().catch(rpcFailed)) === MAINNET_GENESIS_HASH) {
    throw new HttpError(403, "rolling markets never run on mainnet (the RPC is mainnet-beta)");
  }

  const [now, open] = await Promise.all([
    getChainTime(conn),
    fetchAllBattles(conn, { creator: keeper.publicKey, status: "open" }),
  ]).catch(rpcFailed);
  const result: RollingResult = { created: [], skipped: [], mirrored: await mirrorMissing(open) };
  const skip = (asset: RollingAsset, reason: string) => {
    console.warn(`[rolling] ${asset} skipped: ${reason}`);
    result.skipped.push({ asset, reason });
  };

  const due: RollingAsset[] = [];
  for (const asset of ROLLING_ASSETS) {
    const latest = open.filter((b) => b.asset === asset && !isRollingTest(b)).sort((a, b) => b.closeTs - a.closeTs)[0];
    if (latest && latest.closeTs > now + SPAWN_AHEAD_SECS) {
      result.skipped.push({ asset, reason: `${latest.slug} takes bets until ${etClock(latest.closeTs)} ET` });
    } else due.push(asset);
  }
  if (!due.length) return result;

  const lamports = await conn.getBalance(keeper.publicKey).catch(rpcFailed);
  if (lamports < MIN_KEEPER_SOL * LAMPORTS_PER_SOL) {
    const sol = (lamports / LAMPORTS_PER_SOL).toFixed(4);
    for (const asset of due) skip(asset, `keeper ${keeper.publicKey.toBase58()} holds ${sol} SOL, under ${MIN_KEEPER_SOL}`);
    return result;
  }

  // Hermes, else Pyth's sponsored onchain feeds; the age check below applies to both.
  const { prices, sources } = await getPrices(due).catch((e: unknown): PricesResult => {
    console.warn(`[rolling] prices: ${describeError(e)}`);
    return { prices: {}, sources: {} };
  });
  const wall = Math.floor(Date.now() / 1000);
  for (const asset of due) {
    const left = started + BUDGET_MS - Date.now();
    const p = prices[asset];
    if (left < MIN_CREATE_MS) skip(asset, "deferred to the next run");
    else if (!p) skip(asset, "no Pyth price");
    else if (wall - p.publishTime > ROLLING_MAX_PRICE_AGE_SECS) skip(asset, `Pyth price is ${wall - p.publishTime}s old`);
    else {
      try {
        result.created.push(await spawn(ctx, asset, p.price, sources[asset] ?? "hermes", now, left));
      } catch (e) {
        console.error(`[rolling] ${asset} create: ${describeError(e)}`);
        skip(asset, `create failed: ${parseFadeError(e)?.name ?? describeError(e).slice(0, 200)}`);
      }
    }
  }
  return result;
}

async function spawn(
  ctx: Ctx,
  asset: RollingAsset,
  spot: number,
  priceSource: PriceSource,
  now: number,
  timeoutMs: number,
): Promise<RollingCreated> {
  const { conn, keeper, config } = ctx;
  const w = rollingWindow(now);
  const target = rollingTarget(asset, spot);
  const slug = generateSlug();
  const ixs = await buildCreateBattleIxs({
    connection: conn,
    creator: keeper.publicKey,
    slug,
    asset,
    targetUsd: target,
    direction: "above",
    durationSecs: w.expiry - now,
    closeTs: w.close,
    now,
    usdcMint: config.usdcMint,
  });
  const signature = await sendIxs(conn, ixs, keeper, [], { timeoutMs });
  const title = rollingTitle(asset, Number(target), w.expiry);
  console.log(`[rolling] created ${slug}: ${title} (spot ${spot}, ${priceSource}) ${signature}`);

  let synced = false;
  try {
    const b = await readBattle(conn, slug);
    if (b) {
      await upsertRow(b);
      synced = true;
    } else console.warn(`[rolling] ${slug} not readable yet; the next run writes its row`);
  } catch (e) {
    console.error(`[rolling] row ${slug}: ${describeError(e)}`);
  }
  return { asset, slug, title, closeAt: iso(w.close), expiryAt: iso(w.expiry), priceSource, signature, synced };
}

/** Open keeper battles whose row is missing or not ROLLING (a write that failed earlier): write them now. */
async function mirrorMissing(open: BattleAccount[]): Promise<string[]> {
  const done: string[] = [];
  if (!open.length) return done;
  try {
    const { data, error } = await adminDb()
      .from("battles")
      .select("slug, battle_type")
      .in("slug", open.map((b) => b.slug));
    if (error) throw dbError("read rolling rows", error);
    const ok = new Set((data ?? []).filter((r) => r.battle_type === "ROLLING").map((r) => r.slug as string));
    for (const b of open) {
      if (ok.has(b.slug)) continue;
      await upsertRow(b);
      done.push(b.slug);
    }
  } catch (e) {
    console.error(`[rolling] mirror: ${describeError(e)}`);
  }
  return done;
}

/** The columns scripts/rolling-markets.ts writes: the chain fields, no handle, the title as the call, ROLLING. */
async function upsertRow(b: BattleAccount): Promise<void> {
  const { error } = await adminDb()
    .from("battles")
    .upsert(
      {
        ...battleChainFields(b, null),
        kol_handle: null,
        kol_name: null,
        kol_avatar_url: null,
        kol_verified: false,
        call_text: rollingTitle(b.asset ?? "", priceToNumber(b.targetPrice, b.targetExpo), b.expiryTs),
        battle_type: "ROLLING",
      },
      { onConflict: "slug" },
    );
  if (error) throw dbError("upsert rolling battle", error);
}

/** Retried briefly: right after confirmation a load-balanced RPC can answer from a node a slot behind. */
async function readBattle(conn: Connection, slug: string): Promise<BattleAccount | null> {
  for (let i = 0; i < 3; i++) {
    if (i) await sleep(700 * i);
    const b = await fetchBattle(conn, slug);
    if (b) return b;
  }
  return null;
}

const iso = (unixSecs: number) => new Date(unixSecs * 1000).toISOString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
