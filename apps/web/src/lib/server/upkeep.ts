import { LAMPORTS_PER_SOL, SystemProgram, type Connection, type Keypair, type PublicKey } from "@solana/web3.js";
import {
  buildCreateBattleIxs,
  fetchAllBattles,
  fetchBattle,
  fetchConfig,
  generateSlug,
  getChainTime,
  KOL_CALLS,
  kolCallText,
  kolTarget,
  kolWhen,
  MAINNET_GENESIS_HASH,
  parseFadeError,
  priceToNumber,
  type Asset,
  type BattleAccount,
  type KolCall,
} from "@fade/sdk";
import { env } from "./env";
import { HttpError } from "./errors";
import { describeError } from "./http";
import { getPrices, type PricesResult } from "./prices";
import { hermesConfig } from "./pyth";
import { adminKeypair, faucetKeypair, keeperKeypair, rpcFailed, sendIxs, solanaConnection } from "./solana";
import { adminDb, battleChainFields, dbError } from "./sync";

/**
 * Devnet upkeep for /api/cron/upkeep (pg_cron, every 5 min), so the demo keeps going with nobody at a terminal.
 * 1. SOL: devnet SOL arrives on one bot wallet (QuickNode faucet claims go to the keeper). A bot under its low
 *    mark is topped up toward its target by the bot with the most SOL above its floor. Floors sit above low
 *    marks, so a donor never drops low itself.
 * 2. KOL battles: keeps KOL_OPEN_TARGET KOL battles taking bets, made from KOL_CALLS by the admin wallet (never
 *    the keeper, so rolling.ts never counts them as 1H BLITZ). At most one create per run; expiries spread out.
 * Refuses mainnet by cluster name and by the RPC's genesis hash.
 */

type PotName = "faucet" | "keeper" | "admin";

/** SOL marks per bot. Order = who is topped up first when SOL is short. */
const POTS: { name: PotName; low: number; floor: number; target: number }[] = [
  // 0.02 SOL per new judge wallet plus its test-USDC account rent; the faucet stops sending SOL under 0.03.
  { name: "faucet", low: 0.06, floor: 0.12, target: 0.3 },
  // 1H BLITZ rent (~0.0018 SOL a battle, ~0.13 SOL a day) and settle fees.
  { name: "keeper", low: 0.08, floor: 0.2, target: 0.5 },
  // KOL battle rent and set_kol_wallet fees.
  { name: "admin", low: 0.02, floor: 0.05, target: 0.05 },
];
const MIN_MOVE_SOL = 0.005;
const FEE_LAMPORTS = 5_000;

const KOL_OPEN_TARGET = 6;
/** Timers to pick from, in whole hours (the program allows up to 7 days). */
const KOL_HOURS = [6, 12, 24, 48, 72, 120, 168];
/** From this timer on, BTC and SOL only: Pyth's sponsored onchain feeds settle them even if the Hermes key lapses. */
const LONG_HOURS = 48;
const SPONSORED_ASSETS: readonly Asset[] = ["BTC", "SOL"];
/** A battle that stops taking bets sooner than this doesn't count as open. */
const OPEN_MARGIN_SECS = 30 * 60;
const MAX_PRICE_AGE_SECS = 300;
const MIN_CREATOR_SOL = 0.01;

/** pg_net waits 55 s. */
const BUDGET_MS = 45_000;
const MIN_CREATE_MS = 15_000;

export interface UpkeepResult {
  balances: Record<PotName, number>;
  moved: { from: PotName; to: PotName; sol: number; signature: string }[];
  notes: string[];
  kol: { open: number; created?: { slug: string; call: string; hours: number; signature: string }; skipped?: string };
  /** Open admin battles whose row was missing, written this run. */
  mirrored: string[];
}

let inflight: Promise<UpkeepResult> | null = null;

/** One pass; concurrent calls on this instance share it. */
export function upkeepPass(): Promise<UpkeepResult> {
  inflight ??= pass().finally(() => {
    inflight = null;
  });
  return inflight;
}

async function pass(): Promise<UpkeepResult> {
  const started = Date.now();
  const cluster = env("NEXT_PUBLIC_SOLANA_CLUSTER");
  if (cluster === "mainnet" || cluster === "mainnet-beta") throw new HttpError(403, "upkeep never runs on mainnet");
  const conn = solanaConnection();
  if ((await conn.getGenesisHash().catch(rpcFailed)) === MAINNET_GENESIS_HASH) {
    throw new HttpError(403, "upkeep never runs on mainnet (the RPC is mainnet-beta)");
  }
  const keys: Record<PotName, Keypair> = { faucet: faucetKeypair(), keeper: keeperKeypair(), admin: adminKeypair() };

  const { balances, moved, notes } = await rebalance(conn, keys);
  const result: UpkeepResult = { balances, moved, notes, kol: { open: 0 }, mirrored: [] };

  const [config, now, adminOpen] = await Promise.all([
    fetchConfig(conn),
    getChainTime(conn),
    fetchAllBattles(conn, { creator: keys.admin.publicKey, status: "open" }),
  ]).catch(rpcFailed);
  if (!config) throw new HttpError(503, "FADE config not found on this cluster");
  result.mirrored = await mirrorMissing(adminOpen);

  const left = started + BUDGET_MS - Date.now();
  result.kol = await stockKolBattles(conn, keys.admin, config.usdcMint, now, balances.admin, left);
  return result;
}

async function rebalance(conn: Connection, keys: Record<PotName, Keypair>) {
  const infos = await conn.getMultipleAccountsInfo(POTS.map((p) => keys[p.name].publicKey)).catch(rpcFailed);
  const bal = new Map<PotName, number>(POTS.map((p, i) => [p.name, infos[i]?.lamports ?? 0]));
  const moved: UpkeepResult["moved"] = [];
  const notes: string[] = [];
  const lamports = (sol: number) => Math.round(sol * LAMPORTS_PER_SOL);

  for (const to of POTS) {
    const have = bal.get(to.name)!;
    if (have >= lamports(to.low)) continue;
    let donor: (typeof POTS)[number] | null = null;
    let spare = 0;
    for (const p of POTS) {
      const s = bal.get(p.name)! - lamports(p.floor) - FEE_LAMPORTS;
      if (p !== to && s > spare) [donor, spare] = [p, s];
    }
    const amount = Math.min(lamports(to.target) - have, spare);
    if (!donor || amount < lamports(MIN_MOVE_SOL)) {
      notes.push(`${to.name} is low (${sol(have)} SOL) and no bot has SOL to spare`);
      continue;
    }
    try {
      const transfer = SystemProgram.transfer({ fromPubkey: keys[donor.name].publicKey, toPubkey: keys[to.name].publicKey, lamports: amount });
      const signature = await sendIxs(conn, [transfer], keys[donor.name], [], { timeoutMs: 20_000 });
      bal.set(donor.name, bal.get(donor.name)! - amount - FEE_LAMPORTS);
      bal.set(to.name, have + amount);
      moved.push({ from: donor.name, to: to.name, sol: Number(sol(amount)), signature });
      console.log(`[upkeep] moved ${sol(amount)} SOL ${donor.name} -> ${to.name} ${signature}`);
    } catch (e) {
      console.error(`[upkeep] ${donor.name} -> ${to.name}: ${describeError(e)}`);
      notes.push(`moving SOL ${donor.name} -> ${to.name} failed`);
    }
  }
  const balances = Object.fromEntries(POTS.map((p) => [p.name, Number(sol(bal.get(p.name)!))])) as Record<PotName, number>;
  return { balances, moved, notes };
}

async function stockKolBattles(
  conn: Connection,
  admin: Keypair,
  usdcMint: PublicKey,
  now: number,
  adminSol: number,
  leftMs: number,
): Promise<UpkeepResult["kol"]> {
  const { data, error } = await adminDb()
    .from("battles")
    .select("kol_handle, expiry_at")
    .eq("battle_type", "KOL")
    .eq("status", "open")
    .gt("close_at", iso(now + OPEN_MARGIN_SECS));
  if (error) throw dbError("read open KOL battles", error);
  const rows = (data ?? []) as { kol_handle: string | null; expiry_at: string }[];
  const open = rows.length;
  if (open >= KOL_OPEN_TARGET) return { open };
  if (adminSol < MIN_CREATOR_SOL) return { open, skipped: `admin ${admin.publicKey.toBase58()} holds ${adminSol} SOL, under ${MIN_CREATOR_SOL}` };
  if (leftMs < MIN_CREATE_MS) return { open, skipped: "deferred to the next run" };

  const hours = pickHours(now, rows.map((r) => Date.parse(r.expiry_at) / 1000));
  const call = pickCall(hours, rows, now);
  const prices = await getPrices([call.asset])
    .then((r) => r.prices)
    .catch((e: unknown): PricesResult["prices"] => {
      console.warn(`[upkeep] prices: ${describeError(e)}`);
      return {};
    });
  const p = prices[call.asset];
  const age = p ? Math.floor(Date.now() / 1000) - p.publishTime : Infinity;
  if (!p || age > MAX_PRICE_AGE_SECS) return { open, skipped: `no fresh ${call.asset} price` };

  const target = kolTarget(p.price, call.move);
  const slug = generateSlug();
  try {
    const ixs = await buildCreateBattleIxs({
      connection: conn,
      creator: admin.publicKey,
      slug,
      asset: call.asset,
      targetUsd: String(target),
      direction: call.direction,
      durationSecs: hours * 3600,
      now,
      usdcMint,
    });
    const signature = await sendIxs(conn, ixs, admin, [], { timeoutMs: leftMs - 5_000 });
    const text = kolCallText(call, target, kolWhen(hours));
    console.log(`[upkeep] created ${slug}: @${call.kol} ${text} ${signature}`);
    const b = await readBattle(conn, slug);
    if (b) await upsertKolRow(b, call, text);
    else console.warn(`[upkeep] ${slug} not readable yet; the next run writes its row`);
    return { open: open + 1, created: { slug, call: `@${call.kol}: ${text}`, hours, signature } };
  } catch (e) {
    console.error(`[upkeep] create ${slug}: ${describeError(e)}`);
    return { open, skipped: `create failed: ${parseFadeError(e)?.name ?? describeError(e).slice(0, 200)}` };
  }
}

/** The timer whose expiry lands farthest from every open KOL battle's expiry (the shortest on a tie). */
function pickHours(now: number, expiries: number[]): number {
  let best = KOL_HOURS[0];
  let bestGap = -1;
  for (const h of KOL_HOURS) {
    const at = now + h * 3600;
    const gap = expiries.length ? Math.min(...expiries.map((e) => Math.abs(e - at))) : Infinity;
    if (gap > bestGap) [best, bestGap] = [h, gap];
  }
  return best;
}

/** The KOL with the fewest open battles that can settle on this timer; ties rotate by the hour. */
function pickCall(hours: number, rows: { kol_handle: string | null }[], now: number): KolCall {
  const hermes = hermesConfig() !== null;
  const ok = (c: KolCall) => (hours < LONG_HOURS && hermes) || SPONSORED_ASSETS.includes(c.asset);
  const count = (c: KolCall) => rows.filter((r) => r.kol_handle === c.kol).length;
  const turn = Math.floor(now / 3600);
  const order = (i: number) => (i + turn) % KOL_CALLS.length;
  const pick = KOL_CALLS.map((c, i) => ({ c, i }))
    .filter(({ c }) => ok(c))
    .sort((a, b) => count(a.c) - count(b.c) || order(a.i) - order(b.i))[0];
  return pick?.c ?? KOL_CALLS[1]; // BTC always qualifies, so this fallback never runs
}

/** Open admin battles with no row (a write that failed after the create): rebuild the row from the chain. Each
 * (asset, direction) pair in KOL_CALLS is unique, so it names the call; the timer gives the wording. */
async function mirrorMissing(open: BattleAccount[]): Promise<string[]> {
  const done: string[] = [];
  if (!open.length) return done;
  try {
    const { data, error } = await adminDb().from("battles").select("slug").in("slug", open.map((b) => b.slug));
    if (error) throw dbError("read KOL rows", error);
    const have = new Set((data ?? []).map((r) => r.slug as string));
    for (const b of open) {
      if (have.has(b.slug)) continue;
      const call = KOL_CALLS.find((c) => c.asset === b.asset && c.direction === b.direction);
      if (!call) continue;
      const hours = Math.round((b.expiryTs - b.createdTs) / 3600);
      await upsertKolRow(b, call, kolCallText(call, priceToNumber(b.targetPrice, b.targetExpo), kolWhen(hours)));
      done.push(b.slug);
    }
  } catch (e) {
    console.error(`[upkeep] mirror: ${describeError(e)}`);
  }
  return done;
}

/** The columns scripts/seed-devnet.ts writes for a KOL battle: chain fields, the handle, the call, KOL. */
async function upsertKolRow(b: BattleAccount, call: KolCall, text: string): Promise<void> {
  const { error } = await adminDb()
    .from("battles")
    .upsert(
      {
        ...battleChainFields(b, null),
        kol_handle: call.kol,
        kol_name: null,
        kol_avatar_url: null,
        kol_verified: false,
        call_text: text,
        battle_type: "KOL",
      },
      { onConflict: "slug" },
    );
  if (error) throw dbError("upsert KOL battle", error);
}

/** Retried briefly: right after confirmation a load-balanced RPC can answer from a node a slot behind. */
async function readBattle(conn: Connection, slug: string): Promise<BattleAccount | null> {
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => setTimeout(r, 700 * i));
    const b = await fetchBattle(conn, slug);
    if (b) return b;
  }
  return null;
}

const sol = (lamports: number) => (lamports / LAMPORTS_PER_SOL).toFixed(4);
const iso = (unixSecs: number) => new Date(unixSecs * 1000).toISOString();
