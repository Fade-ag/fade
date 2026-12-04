// Seeds the local chain (scripts/localnet.sh must be running):
//   1. init in window mode -> deployments/localnet.json (initCluster from scripts/init-devnet.ts)
//   2. 4 test wallets (.keys/localnet-bettor-{1..4}.json): SOL from the deployer, tUSDC from the faucet
//   3. 6 battles on BTC, SOL, ETH, HYPE, DOGE, targets near the live Hermes price, expiries 4 min to 24 h,
//      bets on both sides (some >= $500), each tx mirrored to Supabase like the backend sync, with a
//      fictional KOL handle + call
//   FADE_CLUSTER=localnet npx tsx scripts/localnet-setup.ts          (from ~/fade)
//   FADE_CLUSTER=localnet npx tsx scripts/localnet-setup.ts --bets   (only one more round of bets on open
//                                                                      battles: live bet alerts in /app)
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram, type Connection, type Keypair } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction } from "@solana/spl-token";
import {
  ASSETS,
  FEEDS,
  buildCreateBattleIxs,
  buildPlaceBetIxs,
  fetchAllBattles,
  fetchBattle,
  fetchPosition,
  formatUsd,
  generateSlug,
  getChainTime,
  priceToNumber,
  toBaseUnits,
  usdcAta,
  type Asset,
  type Direction,
  type Side,
} from "../packages/sdk/src/index";
import { connection, hermesConfig, loadKeypair, run, send, tokenBalance } from "./common";
import { initCluster } from "./init-devnet";
import {
  assertLocalnet,
  insertBets,
  localBettors,
  supabaseDb,
  upsertBattle,
  upsertPositions,
  usdcString,
  type BattleMeta,
  type Db,
} from "./localnet-lib";

const SOL_PER_WALLET = 2;
const USDC_PER_WALLET = 5_000;

interface Spec {
  asset: Asset;
  direction: Direction;
  /** Target = live price x (1 + move), 4 significant digits. */
  move: number;
  secs: number;
  when: string;
  kol: string;
  reason: string;
  /** Bettor index (0-3) that creates the battle, and its seed bet. */
  creator: number;
  seed: [Side, number];
  bets: [number, Side, number][];
}

// Fictional KOL handles (no real accounts intended). The 4-minute ETH battle is the one to settle first.
const SPECS: Spec[] = [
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

/** One more bet per open battle (soonest first) for --bets; the first is big enough for a gold alert. */
const LIVE_ROUND: [Side, number][] = [["fade", 650], ["ride", 40], ["ride", 120], ["fade", 25]];

run(async () => {
  assertLocalnet();
  const conn = connection();
  const db = supabaseDb();
  if (!db) throw new Error("Supabase not configured (NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in apps/web/.env.local)");
  const liveOnly = process.argv.includes("--bets");

  const dep = await initCluster();
  const mint = new PublicKey(dep.usdcMint);
  const bettors = localBettors(true);
  await fund(conn, mint, bettors);

  if (liveOnly) {
    await liveRound(conn, db, mint, bettors);
    return;
  }

  const hermes = hermesConfig();
  if (!hermes) throw new Error("PYTH_API_KEY missing: targets come from Hermes, and localnet settles only through Hermes");
  const spot = await hermesSpot(hermes);
  console.log(`\nspot (Hermes): ${ASSETS.map((a) => `${a} ${formatUsd(spot[a], spot[a] < 1 ? 5 : 2)}`).join("  ")}`);

  const seeded: string[] = [];
  for (const spec of SPECS) seeded.push(await seedBattle(conn, db, mint, bettors, spec, spot[spec.asset]));

  console.log("\nbattles (soonest expiry first):");
  for (const line of seeded) console.log(`  ${line}`);
  console.log("\nnext: FADE_CLUSTER=localnet npx tsx scripts/localnet-keeper.ts --wait   (settles the 4-minute ETH battle, claims)");
});

async function fund(conn: Connection, mint: PublicKey, bettors: Keypair[]): Promise<void> {
  const deployer = loadKeypair("deployer");
  const faucet = loadKeypair("faucet");
  const solIxs = [];
  for (const b of bettors) {
    const bal = await conn.getBalance(b.publicKey);
    if (bal < (SOL_PER_WALLET / 2) * LAMPORTS_PER_SOL) {
      solIxs.push(
        SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: b.publicKey, lamports: SOL_PER_WALLET * LAMPORTS_PER_SOL - bal }),
      );
    }
  }
  if (solIxs.length) await send(conn, `SOL -> ${solIxs.length} test wallets`, solIxs, deployer);

  const target = toBaseUnits(USDC_PER_WALLET);
  const mintIxs = [];
  for (const b of bettors) {
    const ata = usdcAta(b.publicKey, mint);
    const bal = await tokenBalance(conn, ata);
    if (bal < target / BigInt(2)) {
      mintIxs.push(
        createAssociatedTokenAccountIdempotentInstruction(deployer.publicKey, ata, b.publicKey, mint),
        createMintToInstruction(mint, ata, faucet.publicKey, target - bal),
      );
    }
  }
  if (mintIxs.length) await send(conn, `tUSDC -> ${mintIxs.length / 2} test wallets`, mintIxs, deployer, [faucet]);
  console.log("test wallets (.keys/localnet-bettor-{1..4}.json):");
  for (const [i, b] of bettors.entries()) {
    const sol = (await conn.getBalance(b.publicKey)) / LAMPORTS_PER_SOL;
    const usdc = await tokenBalance(conn, usdcAta(b.publicKey, mint));
    console.log(`  ${i + 1} ${b.publicKey.toBase58()}  ${sol.toFixed(2)} SOL  ${formatUsd(usdc)} tUSDC`);
  }
}

/** Latest Hermes price per asset (the key is sent as a Bearer token, never printed). */
async function hermesSpot(hermes: { endpoint: string; apiKey: string }): Promise<Record<Asset, number>> {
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

const fmtTarget = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 8 });

async function seedBattle(
  conn: Connection,
  db: Db,
  mint: PublicKey,
  bettors: Keypair[],
  spec: Spec,
  spot: number,
): Promise<string> {
  const target = Number((spot * (1 + spec.move)).toPrecision(4));
  const slug = generateSlug();
  const creator = bettors[spec.creator];
  const meta: BattleMeta = {
    kol_handle: spec.kol,
    call_text: `${spec.asset} ${spec.direction === "above" ? "over" : "under"} $${fmtTarget(target)} ${spec.when}. ${spec.reason}`,
  };
  console.log(`\n${slug}: ${spec.asset} ${spec.direction} $${fmtTarget(target)}, ${spec.secs}s, @${spec.kol}`);

  const [seedSide, seedUsd] = spec.seed;
  const createSig = await send(
    conn,
    `create + seed ${seedSide.toUpperCase()} ${seedUsd}`,
    await buildCreateBattleIxs({
      connection: conn,
      creator: creator.publicKey,
      slug,
      asset: spec.asset,
      targetUsd: String(target),
      direction: spec.direction,
      durationSecs: spec.secs,
      seed: { side: seedSide, amount: toBaseUnits(seedUsd) },
      usdcMint: mint,
    }),
    creator,
  );
  await mirrorBet(conn, db, slug, createSig, creator.publicKey, seedSide, seedUsd, meta);
  for (const [who, side, usd] of spec.bets) await placeBet(conn, db, mint, bettors[who], slug, side, usd);

  const b = (await fetchBattle(conn, slug))!;
  return `${slug}  ${spec.asset.padEnd(4)} ${spec.direction} $${fmtTarget(target)}  expires ${new Date(b.expiryTs * 1000).toISOString()}  RIDE ${formatUsd(b.ridePool)} / FADE ${formatUsd(b.fadePool)}`;
}

async function placeBet(conn: Connection, db: Db, mint: PublicKey, user: Keypair, slug: string, side: Side, usd: number) {
  const sig = await send(
    conn,
    `${side.toUpperCase()} ${usd}`,
    await buildPlaceBetIxs({ connection: conn, user: user.publicKey, slug, side, amount: toBaseUnits(usd), usdcMint: mint }),
    user,
  );
  await mirrorBet(conn, db, slug, sig, user.publicKey, side, usd);
}

/** What the backend sync does for a bet tx: battle row (pools), the bet (block time), the bettor's position. */
async function mirrorBet(
  conn: Connection,
  db: Db,
  slug: string,
  signature: string,
  wallet: PublicKey,
  side: Side,
  usd: number,
  meta?: BattleMeta,
) {
  const [battle, tx] = await Promise.all([
    fetchBattle(conn, slug),
    conn.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }),
  ]);
  if (!battle) throw new Error(`battle ${slug} not found after ${signature}`);
  await upsertBattle(db, battle, meta);
  await insertBets(db, [
    {
      signature,
      battle_slug: slug,
      wallet: wallet.toBase58(),
      side,
      amount: usdcString(toBaseUnits(usd)),
      created_at: new Date((tx?.blockTime ?? Math.floor(Date.now() / 1000)) * 1000).toISOString(),
    },
  ]);
  const pos = await fetchPosition(conn, battle.address, wallet);
  if (pos) await upsertPositions(db, slug, [pos]);
}

async function liveRound(conn: Connection, db: Db, mint: PublicKey, bettors: Keypair[]) {
  const now = await getChainTime(conn);
  const open = (await fetchAllBattles(conn, { status: "open" }))
    .filter((b) => b.closeTs > now + 15)
    .sort((a, b) => a.expiryTs - b.expiryTs)
    .slice(0, LIVE_ROUND.length);
  if (!open.length) throw new Error("no open battles taking bets; run without --bets to seed new ones");
  for (const [i, b] of open.entries()) {
    const [side, usd] = LIVE_ROUND[i];
    console.log(`\n${b.slug} (${b.asset})`);
    await placeBet(conn, db, mint, bettors[(i + 1) % bettors.length], b.slug, side, usd);
  }
}
