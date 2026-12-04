// Rolling Pyth markets ("1H BLITZ"), next to the settle bot: one open 1-hour battle on SOL, BTC and ETH at all
// times, so LIVE has onchain action without waiting for a KOL.
//
// Each pass, per asset: if none of our rolling battles still takes bets, create one. Expiry = the first full hour
// at least 30 min out ("SOL over $68.50 by 9:00 PM ET"), bets lock 10 min before it, target = the live Hermes price
// rounded to a clean tick. Steady state: a battle locks at :50, the next one spawns that minute and takes bets for
// an hour. The house wallet (optional) then bets the same amount on RIDE and FADE so the pot never sits at $0,
// unless its USDC or SOL is under the floor. The settle bot settles at expiry with Pyth's price
// (scripts/localnet-keeper.ts here, /api/keeper/settle on devnet); each pass here claims what the house is owed.
// Rows go to Supabase with battle_type ROLLING (1H BLITZ badge; LIVE lists them after the KOL battles).
//
//   FADE_CLUSTER=localnet npx tsx scripts/rolling-markets.ts                 one pass (from ~/fade)
//   FADE_CLUSTER=localnet npx tsx scripts/rolling-markets.ts --loop          a pass every 60 s; Ctrl-C stops
//   FADE_CLUSTER=localnet npx tsx scripts/rolling-markets.ts --minutes 3 --assets SOL
//       test windows: 3-minute battles, bets lock 1 min before expiry, no hour alignment. Test and hourly
//       battles never count for each other (under 30 min = test).
//   FADE_CLUSTER=localnet npx tsx scripts/rolling-markets.ts --fund-house    localnet: top the house wallet up, exit
//
// Env (the process, else apps/web/.env.local). Secret keys are never printed.
//   ROLLING_CREATOR_KEYPAIR   path of the wallet that creates (pays rent for) the battles; default .keys/keeper.json.
//                             "Our" rolling battles are the ones this wallet created.
//   HOUSE_SEED_PRIVATE_KEY    house wallet secret key, base58 or a JSON byte array; or HOUSE_SEED_KEYPAIR (a path).
//                             localnet default: .keys/localnet-house.json, created and funded on first run.
//   HOUSE_SEED_USDC_PER_SIDE  USDC the house bets on each side; default 0 (off), 25 on localnet
//   HOUSE_SEED_MIN_USDC       skip seeding under this house USDC balance; default 4 x per side
//   HOUSE_SEED_MIN_SOL        skip seeding under this house SOL balance; default 0.05
//   ROLLING_ALLOW_MAINNET=1   required on mainnet-beta
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { utils } from "@coral-xyz/anchor";
import { Keypair, LAMPORTS_PER_SOL, SystemProgram, type Connection, type PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction } from "@solana/spl-token";
import {
  FEEDS,
  buildClaimPayoutIxs,
  buildCreateBattleIxs,
  buildPlaceBetIxs,
  fetchAllBattles,
  fetchBattle,
  fetchConfig,
  fetchPosition,
  fetchPositionsForUser,
  finalPayout,
  formatUsd,
  generateSlug,
  getChainTime,
  priceToNumber,
  toBaseUnits,
  usdcAta,
  type Asset,
  type BattleAccount,
  type Side,
} from "../packages/sdk/src/index";
import { CLUSTER, connection, hermesConfig, keyPath, loadKeypair, loadKeypairFile, run, send, sleep, tokenBalance, webEnvLocal } from "./common";
import { getRows, insertBets, markClaimed, supabaseDb, upsertBattle, upsertHouseWallet, upsertPositions, usdcString, type BattleMeta, type Db } from "./localnet-lib";

// TODO(NVDA): add NVDA during US market hours once (1) our Pyth key is entitled to Equity.US.NVDA/USD (the trial
// key is not), (2) NVDA is a battle asset (FEEDS in packages/sdk, the battles.asset check, the web's Asset type),
// and (3) spawns are gated to Mon-Fri 9:30-16:00 ET minus exchange holidays, with expiry inside the session.
const ROLLING_ASSETS = ["SOL", "BTC", "ETH"] as const satisfies readonly Asset[];
type RollingAsset = (typeof ROLLING_ASSETS)[number];
/** Clean target steps: SOL $68.50, BTC $52,100, ETH $1,605. */
const TICK: Record<RollingAsset, number> = { SOL: 0.5, BTC: 50, ETH: 5 };

const HOUR = 3600;
/** Bets lock this long before expiry. */
const LOCK_SECS = 600;
/** Expiry is the first full hour at least this far out: a cold start gets 40-90 min, then 70 (60 of betting). */
const MIN_LEAD_SECS = 30 * 60;
/** Battles shorter than this are --minutes test windows. */
const TEST_MAX_SECS = 30 * 60;
/** Spawn the next window when the current one locks within a loop tick, so there is no gap. */
const SPAWN_AHEAD_SECS = 60;
/** Never set a target from a Hermes price older than this. */
const MAX_PRICE_AGE_SECS = 60;
const LOOP_MS = 60_000;
const ET = "America/New_York";

// localnet house wallet funding (deployer SOL, faucet-minted tUSDC, as scripts/localnet-setup.ts does)
const HOUSE_SOL = 2;
const HOUSE_USDC = 10_000;

interface Ctx {
  conn: Connection;
  mint: PublicKey;
  db: Db | null;
  hermes: { endpoint: string; apiKey: string };
  creator: Keypair;
  house: Keypair | null;
  perSide: number;
  minUsdc: number;
  minSol: number;
  assets: RollingAsset[];
  /** Test window length in minutes; null = hourly. */
  minutes: number | null;
}

run(async () => {
  const args = process.argv.slice(2);
  const opt = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const fileEnv = webEnvLocal();
  const env = (name: string) => process.env[name] || fileEnv.get(name) || undefined;

  if (CLUSTER === "mainnet-beta" && env("ROLLING_ALLOW_MAINNET") !== "1") {
    throw new Error("mainnet-beta: set ROLLING_ALLOW_MAINNET=1 to spawn real-money battles");
  }
  const conn = connection();
  const config = await fetchConfig(conn);
  if (!config) throw new Error("config not initialized for this cluster");
  const hermes = hermesConfig();
  if (!hermes) throw new Error("PYTH_API_KEY missing: targets come from Hermes");
  const db = supabaseDb();
  if (!db) console.warn("Supabase not configured: chain only, the LIVE feed won't list these battles");

  const minutes = opt("--minutes") === undefined ? null : Number(opt("--minutes"));
  if (minutes !== null && !(minutes >= 2 && minutes * 60 < TEST_MAX_SECS)) {
    throw new Error(`--minutes must be 2 to ${TEST_MAX_SECS / 60 - 1}`);
  }
  const assets = (opt("--assets")?.split(",").map((a) => a.trim().toUpperCase()) ?? [...ROLLING_ASSETS]) as RollingAsset[];
  for (const a of assets) {
    if (!ROLLING_ASSETS.includes(a)) throw new Error(`--assets: ${a} is not one of ${ROLLING_ASSETS.join(", ")}`);
  }

  const perSide = num(env("HOUSE_SEED_USDC_PER_SIDE") ?? (CLUSTER === "localnet" ? "25" : "0"), "HOUSE_SEED_USDC_PER_SIDE");
  const creatorPath = env("ROLLING_CREATOR_KEYPAIR");
  const ctx: Ctx = {
    conn,
    mint: config.usdcMint,
    db,
    hermes,
    creator: creatorPath ? loadKeypairFile(creatorPath) : loadKeypair("keeper"),
    house: null,
    perSide,
    minUsdc: num(env("HOUSE_SEED_MIN_USDC") ?? String(perSide * 4), "HOUSE_SEED_MIN_USDC"),
    minSol: num(env("HOUSE_SEED_MIN_SOL") ?? "0.05", "HOUSE_SEED_MIN_SOL"),
    assets,
    minutes,
  };
  if (perSide > 0 && toBaseUnits(perSide) < config.minBet) {
    throw new Error(`HOUSE_SEED_USDC_PER_SIDE ${perSide} is under the program's minimum bet ${formatUsd(config.minBet)}`);
  }

  // Loaded whenever one is configured (or the localnet file exists), so the house still claims with seeding off.
  const house = houseWallet(env, perSide > 0 || args.includes("--fund-house"));
  if (house) {
    ctx.house = house.kp;
    if (CLUSTER === "localnet" && (house.created || args.includes("--fund-house"))) await fundHouse(conn, ctx.mint, house.kp.publicKey);
    if (db) await upsertHouseWallet(db, house.kp.publicKey.toBase58());
  }
  await describe(ctx);
  if (args.includes("--fund-house")) return;

  const loop = args.includes("--loop");
  for (;;) {
    try {
      await pass(ctx);
    } catch (e) {
      if (!loop) throw e;
      console.error(`pass failed, retrying in ${LOOP_MS / 1000}s: ${(e as Error).message}`);
    }
    if (!loop) break;
    await sleep(LOOP_MS);
  }
});

function num(v: string, name: string): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a number >= 0`);
  return n;
}

// ------------------------------------------------------------------ one pass

async function pass(ctx: Ctx): Promise<void> {
  const { conn } = ctx;
  const now = await getChainTime(conn);
  const ours = await fetchAllBattles(conn, { creator: ctx.creator.publicKey });
  const open = ours.filter((b) => b.status === "open");
  await mirrorMissing(ctx, open);

  // This mode's battles only: test windows never stand in for the hourly ones, or the reverse.
  // Test windows wait for the lock (no overlap to read through); hourly ones spawn a tick ahead (no gap).
  const mode = ours.filter((b) => isTest(b) === (ctx.minutes !== null));
  const ahead = ctx.minutes !== null ? 0 : SPAWN_AHEAD_SECS;
  const due = ctx.assets.filter((a) => !mode.some((b) => b.asset === a && b.status === "open" && b.closeTs > now + ahead));
  let spawned = 0;
  if (due.length) {
    const prices = await hermesPrices(ctx.hermes, due);
    const wall = Math.floor(Date.now() / 1000);
    for (const asset of due) {
      const p = prices.get(asset);
      if (!p) {
        console.warn(`  ${asset}: no Hermes price, skipped`);
        continue;
      }
      if (wall - p.publishTime > MAX_PRICE_AGE_SECS) {
        console.warn(`  ${asset}: Hermes price is ${wall - p.publishTime}s old, skipped`);
        continue;
      }
      try {
        await spawn(ctx, asset, p.price, now);
        spawned++;
      } catch (e) {
        console.error(`  ${asset} not spawned: ${(e as Error).message}`);
      }
    }
  }

  const claims = await claimHouse(ctx, new Map(ours.map((b) => [b.address.toBase58(), b])));
  const after = spawned ? (await fetchAllBattles(conn, { creator: ctx.creator.publicKey, status: "open" })) : open;
  const t = await getChainTime(conn);
  const lines = after
    .filter((b) => isTest(b) === (ctx.minutes !== null))
    .sort((a, b) => a.expiryTs - b.expiryTs)
    .map((b) => `${b.slug} ${b.asset} ${b.closeTs > t ? `bets ${b.closeTs - t}s` : "locked"} exp ${b.expiryTs - t}s pot ${formatUsd(b.ridePool + b.fadePool)}`);
  console.log(`\npass ${new Date().toISOString()}: ${spawned} spawned, ${claims} house claims${lines.length ? `\n  ${lines.join("\n  ")}` : ""}`);
}

const isTest = (b: BattleAccount) => b.expiryTs - b.createdTs < TEST_MAX_SECS;

function hourlyWindow(now: number): { expiry: number; close: number } {
  const expiry = Math.ceil((now + MIN_LEAD_SECS) / HOUR) * HOUR;
  return { expiry, close: expiry - LOCK_SECS };
}

function testWindow(now: number, minutes: number): { expiry: number; close: number } {
  const secs = Math.round(minutes * 60);
  const expiry = now + secs;
  return { expiry, close: expiry - Math.min(LOCK_SECS, Math.max(30, Math.floor(secs / 3))) };
}

async function spawn(ctx: Ctx, asset: RollingAsset, spot: number, now: number): Promise<void> {
  const w = ctx.minutes !== null ? testWindow(now, ctx.minutes) : hourlyWindow(now);
  const target = cleanTarget(asset, spot);
  const slug = generateSlug();
  const title = titleFor(asset, Number(target), w.expiry);
  console.log(`\n${slug}: ${title}  (spot ${spot}, bets lock ${clock(w.close)} ET)`);
  await send(
    ctx.conn,
    `create ${asset} ${ctx.minutes !== null ? `${ctx.minutes}m test` : "1H BLITZ"}`,
    await buildCreateBattleIxs({
      connection: ctx.conn,
      creator: ctx.creator.publicKey,
      slug,
      asset,
      targetUsd: target,
      direction: "above",
      durationSecs: w.expiry - now,
      closeTs: w.close,
      now,
      usdcMint: ctx.mint,
    }),
    ctx.creator,
  );
  const b = await fetchBattle(ctx.conn, slug);
  if (!b) throw new Error(`battle ${slug} not found after create`);
  if (ctx.db) await upsertBattle(ctx.db, b, rollingMeta(b));
  await seed(ctx, b);
}

/** Supabase columns the chain doesn't carry: no handle, the title as the call, ROLLING. */
function rollingMeta(b: BattleAccount): BattleMeta {
  return {
    kol_handle: null,
    call_text: titleFor(b.asset ?? "", priceToNumber(b.targetPrice, b.targetExpo), b.expiryTs),
    battle_type: "ROLLING",
  };
}

/** A row the spawn didn't get to write (Supabase down for a moment): write it now. */
async function mirrorMissing(ctx: Ctx, open: BattleAccount[]): Promise<void> {
  if (!ctx.db || !open.length) return;
  const rows = await getRows<{ slug: string; battle_type: string }>(
    ctx.db,
    `battles?slug=in.(${open.map((b) => b.slug).join(",")})&select=slug,battle_type`,
  );
  const ok = new Set(rows.filter((r) => r.battle_type === "ROLLING").map((r) => r.slug));
  for (const b of open) {
    if (ok.has(b.slug)) continue;
    await upsertBattle(ctx.db, b, rollingMeta(b));
    console.log(`  mirrored ${b.slug} (${b.asset}) to Supabase`);
  }
}

// ------------------------------------------------------------------ prices + titles

/** Latest Hermes price per asset (the key is sent as a Bearer token, never printed). */
async function hermesPrices(
  hermes: { endpoint: string; apiKey: string },
  assets: readonly RollingAsset[],
): Promise<Map<RollingAsset, { price: number; publishTime: number }>> {
  const ids = assets.map((a) => `ids[]=${FEEDS[a].feedId}`).join("&");
  const res = await fetch(`${hermes.endpoint.replace(/\/+$/, "")}/v2/updates/price/latest?${ids}&parsed=true`, {
    headers: { Authorization: `Bearer ${hermes.apiKey}` },
  });
  if (!res.ok) throw new Error(`Hermes ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { parsed?: { id: string; price: { price: string; expo: number; publish_time: number } }[] };
  const out = new Map<RollingAsset, { price: number; publishTime: number }>();
  for (const a of assets) {
    const p = body.parsed?.find((x) => `0x${x.id.replace(/^0x/, "").toLowerCase()}` === FEEDS[a].feedId);
    if (p) out.set(a, { price: priceToNumber(BigInt(p.price.price), p.price.expo), publishTime: p.price.publish_time });
  }
  return out;
}

/** Spot rounded to the asset's tick, as a decimal string for the SDK ("68.5", "52100"). */
function cleanTarget(asset: RollingAsset, spot: number): string {
  const tick = TICK[asset];
  const decimals = (String(tick).split(".")[1] ?? "").length;
  return (Math.round(spot / tick) * tick).toFixed(decimals);
}

/** "SOL over $68.50 by 9:00 PM ET" (US Eastern, like the reels' CLOSES 7:00 PM ET). */
function titleFor(asset: string, target: number, expiryTs: number): string {
  const tick = TICK[asset as RollingAsset] ?? 1;
  const digits = tick < 1 ? 2 : 0;
  const usd = target.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${asset} over $${usd} by ${clock(expiryTs)} ET`;
}

const clock = (unixSecs: number) =>
  new Date(unixSecs * 1000).toLocaleTimeString("en-US", { timeZone: ET, hour: "numeric", minute: "2-digit" });

// ------------------------------------------------------------------ house wallet

function houseWallet(env: (name: string) => string | undefined, needed: boolean): { kp: Keypair; created: boolean } | null {
  const raw = env("HOUSE_SEED_PRIVATE_KEY");
  if (raw) return { kp: parseSecret(raw), created: false };
  const path = env("HOUSE_SEED_KEYPAIR");
  if (path) return { kp: loadKeypairFile(path), created: false };
  if (CLUSTER !== "localnet") {
    if (needed) console.warn("no HOUSE_SEED_PRIVATE_KEY / HOUSE_SEED_KEYPAIR: battles spawn unseeded");
    return null;
  }
  const file = keyPath("localnet-house");
  if (existsSync(file)) return { kp: loadKeypairFile(file), created: false };
  if (!needed) return null;
  const kp = Keypair.generate();
  writeFileSync(file, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
  chmodSync(file, 0o600);
  return { kp, created: true };
}

/** base58 or a JSON byte array. Errors never echo the input. */
function parseSecret(raw: string): Keypair {
  try {
    const t = raw.trim();
    const bytes = t.startsWith("[") ? Uint8Array.from(JSON.parse(t) as number[]) : utils.bytes.bs58.decode(t);
    return Keypair.fromSecretKey(bytes);
  } catch {
    throw new Error("HOUSE_SEED_PRIVATE_KEY is not a valid secret key (base58 or a JSON byte array)");
  }
}

async function fundHouse(conn: Connection, mint: PublicKey, house: PublicKey): Promise<void> {
  const deployer = loadKeypair("deployer");
  const faucet = loadKeypair("faucet");
  const lamports = await conn.getBalance(house);
  if (lamports < (HOUSE_SOL / 2) * LAMPORTS_PER_SOL) {
    await send(
      conn,
      `SOL -> house`,
      [SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: house, lamports: HOUSE_SOL * LAMPORTS_PER_SOL - lamports })],
      deployer,
    );
  }
  const ata = usdcAta(house, mint);
  const target = toBaseUnits(HOUSE_USDC);
  const bal = await tokenBalance(conn, ata);
  if (bal < target / BigInt(2)) {
    await send(
      conn,
      `tUSDC -> house`,
      [
        createAssociatedTokenAccountIdempotentInstruction(deployer.publicKey, ata, house, mint),
        createMintToInstruction(mint, ata, faucet.publicKey, target - bal),
      ],
      deployer,
      [faucet],
    );
  }
}

/** Equal RIDE and FADE bets from the house, unless it is under a floor. Two txs: bets are one row per tx + wallet. */
async function seed(ctx: Ctx, b: BattleAccount): Promise<void> {
  const h = ctx.house;
  if (!h || ctx.perSide <= 0) return;
  const [lamports, usdc] = await Promise.all([ctx.conn.getBalance(h.publicKey), tokenBalance(ctx.conn, usdcAta(h.publicKey, ctx.mint))]);
  const stake = toBaseUnits(ctx.perSide);
  if (lamports < ctx.minSol * LAMPORTS_PER_SOL || usdc < toBaseUnits(ctx.minUsdc) || usdc < stake * BigInt(2)) {
    console.warn(
      `  house seed skipped: ${(lamports / LAMPORTS_PER_SOL).toFixed(3)} SOL, ${formatUsd(usdc)} USDC ` +
        `(floors ${ctx.minSol} SOL, $${ctx.minUsdc} USDC; needs $${ctx.perSide * 2})`,
    );
    return;
  }
  for (const side of ["ride", "fade"] as const) {
    const sig = await send(
      ctx.conn,
      `house ${side.toUpperCase()} $${ctx.perSide}`,
      await buildPlaceBetIxs({ connection: ctx.conn, user: h.publicKey, slug: b.slug, side, amount: stake, usdcMint: ctx.mint }),
      h,
    );
    if (ctx.db) await mirrorBet(ctx, ctx.db, b.slug, sig, h.publicKey, side, stake);
  }
}

/** What the backend sync does for a bet tx: battle row (pools), the bet (block time), the bettor's position. */
async function mirrorBet(ctx: Ctx, db: Db, slug: string, signature: string, wallet: PublicKey, side: Side, amount: bigint) {
  const [battle, tx] = await Promise.all([
    fetchBattle(ctx.conn, slug),
    ctx.conn.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }),
  ]);
  if (!battle) throw new Error(`battle ${slug} not found after ${signature}`);
  await upsertBattle(db, battle);
  await insertBets(db, [
    {
      signature,
      battle_slug: slug,
      wallet: wallet.toBase58(),
      side,
      amount: usdcString(amount),
      created_at: new Date((tx?.blockTime ?? Math.floor(Date.now() / 1000)) * 1000).toISOString(),
    },
  ]);
  const pos = await fetchPosition(ctx.conn, battle.address, wallet);
  if (pos) await upsertPositions(db, slug, [pos]);
}

/** Winnings or void refunds the house is owed on final battles, so its stake comes back. */
async function claimHouse(ctx: Ctx, battles: Map<string, BattleAccount>): Promise<number> {
  const h = ctx.house;
  if (!h) return 0;
  let claims = 0;
  for (const pos of await fetchPositionsForUser(ctx.conn, h.publicKey)) {
    const b = battles.get(pos.battle.toBase58());
    if (!b || b.status === "open") continue;
    const owed = finalPayout(b, pos);
    if (owed <= BigInt(0)) continue;
    await send(
      ctx.conn,
      `${b.slug} house claim ${formatUsd(owed)}`,
      await buildClaimPayoutIxs({ connection: ctx.conn, user: h.publicKey, slug: b.slug, usdcMint: ctx.mint }),
      h,
    );
    if (ctx.db) await markClaimed(ctx.db, b.slug, h.publicKey.toBase58());
    claims++;
  }
  return claims;
}

async function describe(ctx: Ctx): Promise<void> {
  const mode = ctx.minutes !== null ? `${ctx.minutes}-minute test windows` : "hourly windows";
  console.log(`rolling markets on ${CLUSTER}: ${ctx.assets.join(", ")}, ${mode}`);
  console.log(`  creator ${ctx.creator.publicKey.toBase58()}  ${((await ctx.conn.getBalance(ctx.creator.publicKey)) / LAMPORTS_PER_SOL).toFixed(3)} SOL`);
  if (!ctx.house) {
    console.log("  house seeding off");
    return;
  }
  const [lamports, usdc] = await Promise.all([
    ctx.conn.getBalance(ctx.house.publicKey),
    tokenBalance(ctx.conn, usdcAta(ctx.house.publicKey, ctx.mint)),
  ]);
  console.log(
    `  house   ${ctx.house.publicKey.toBase58()}  ${(lamports / LAMPORTS_PER_SOL).toFixed(3)} SOL  ${formatUsd(usdc)} USDC  ` +
      `seeds $${ctx.perSide}/side, floors ${ctx.minSol} SOL / $${ctx.minUsdc}`,
  );
}
