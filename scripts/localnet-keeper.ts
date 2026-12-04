// Local keeper. Supabase pg_cron can't reach localhost, so this settles expired localnet battles with the
// SDK keeper (settleBattle, the same code the web's /api/keeper/settle runs; nothing pushes sponsored
// prices on localnet, so it posts the Hermes update at expiry), claims payouts for the local test wallets,
// and mirrors battles + positions to Supabase.
//   FADE_CLUSTER=localnet npx tsx scripts/localnet-keeper.ts          (one sweep, from ~/fade)
//   FADE_CLUSTER=localnet npx tsx scripts/localnet-keeper.ts --wait   (first waits for the next expiry)
//   FADE_CLUSTER=localnet npx tsx scripts/localnet-keeper.ts --loop   (sweeps every 60 s; Ctrl-C stops)
import type { Connection, Keypair, PublicKey } from "@solana/web3.js";
import {
  buildClaimPayoutIxs,
  fetchAllBattles,
  fetchBattle,
  fetchConfig,
  fetchPositionsForUser,
  finalPayout,
  formatUsd,
  getChainTime,
  priceToNumber,
  settleBattle,
} from "../packages/sdk/src/index";
import { connection, hermesConfig, link, loadKeypair, run, send, sleep } from "./common";
import { assertLocalnet, localBettors, markClaimed, supabaseDb, upsertBattle, type Db } from "./localnet-lib";

const LOOP_MS = 60_000;

interface Ctx {
  conn: Connection;
  keeper: Keypair;
  hermes: { endpoint: string; apiKey: string };
  db: Db | null;
  bettors: Keypair[];
  usdcMint: PublicKey;
}

run(async () => {
  assertLocalnet();
  const conn = connection();
  const config = await fetchConfig(conn);
  if (!config) throw new Error("config not initialized; run scripts/localnet-setup.ts first");
  const hermes = hermesConfig();
  if (!hermes) throw new Error("PYTH_API_KEY missing: localnet settles only through Hermes");
  const db = supabaseDb();
  if (!db) console.warn("Supabase not configured: chain only, no mirror");
  const ctx: Ctx = {
    conn,
    keeper: loadKeypair("keeper"),
    hermes: { endpoint: hermes.endpoint, apiKey: hermes.apiKey },
    db,
    bettors: localBettors(),
    usdcMint: config.usdcMint,
  };
  const args = new Set(process.argv.slice(2));
  const loop = args.has("--loop");

  if (args.has("--wait")) await waitForNextExpiry(conn);
  for (;;) {
    try {
      await sweep(ctx);
    } catch (e) {
      if (!loop) throw e;
      console.error(`sweep failed, retrying in ${LOOP_MS / 1000}s: ${(e as Error).message}`);
    }
    if (!loop) break;
    await sleep(LOOP_MS);
  }
});

async function sweep({ conn, keeper, hermes, db, bettors, usdcMint }: Ctx): Promise<void> {
  // 1. Settle (or void) every expired open battle, oldest expiry first.
  const now = await getChainTime(conn);
  const due = (await fetchAllBattles(conn, { status: "open" }))
    .filter((b) => b.expiryTs <= now)
    .sort((a, b) => a.expiryTs - b.expiryTs);
  for (const b of due) {
    console.log(`\nsettle ${b.slug} (${b.asset} ${b.direction} ${fmtPrice(b.targetPrice, b.targetExpo)}, expired ${now - b.expiryTs}s ago)`);
    try {
      const r = await settleBattle({ connection: conn, payer: keeper, slug: b.slug, hermes, log: (m) => console.log(`  keeper: ${m}`) });
      for (const sig of r.signatures) console.log(`  ${`${r.mode} tx`.padEnd(14)} ${link(sig)}`);
      const after = (await fetchBattle(conn, b.slug))!;
      if (r.mode !== "void") {
        console.log(
          `  publish_time ${r.publishTime} (expiry ${b.expiryTs}, prev ${r.prevPublishTime})  ` +
            `price ${fmtPrice(after.settlePrice, after.settleExpo)} -> ${after.status} ${after.outcome ?? ""}`,
        );
      } else {
        console.log(`  -> ${after.status}`);
      }
      if (db) await upsertBattle(db, after);
    } catch (e) {
      console.error(`  ${b.slug} not settled: ${(e as Error).message}`);
    }
  }

  // 2. Claim what the local test wallets are owed on final battles (winnings or void refunds).
  const battles = new Map((await fetchAllBattles(conn)).map((b) => [b.address.toBase58(), b]));
  let claims = 0;
  for (const user of bettors) {
    for (const pos of await fetchPositionsForUser(conn, user.publicKey)) {
      const b = battles.get(pos.battle.toBase58());
      if (!b || b.status === "open") continue;
      const owed = finalPayout(b, pos);
      if (owed <= BigInt(0)) continue;
      await send(
        conn,
        `${b.slug} claim ${formatUsd(owed)} ${user.publicKey.toBase58().slice(0, 4)}`,
        await buildClaimPayoutIxs({ connection: conn, user: user.publicKey, slug: b.slug, usdcMint }),
        user,
      );
      if (db) await markClaimed(db, b.slug, user.publicKey.toBase58());
      claims++;
    }
  }
  console.log(`\nsweep ${new Date().toISOString()}: ${due.length} settled or voided, ${claims} claims`);
}

function fmtPrice(price: bigint, expo: number): string {
  return `$${priceToNumber(price, expo).toLocaleString("en-US", { maximumFractionDigits: 8 })}`;
}

async function waitForNextExpiry(conn: Connection): Promise<void> {
  const open = await fetchAllBattles(conn, { status: "open" });
  if (!open.length) return;
  const next = open.reduce((a, b) => (a.expiryTs <= b.expiryTs ? a : b));
  for (;;) {
    const left = next.expiryTs - (await getChainTime(conn));
    if (left <= 0) return;
    console.log(`waiting ${left}s for ${next.slug} (${next.asset}) to expire (cluster clock)`);
    await sleep(Math.min(left, 30) * 1000);
  }
}
