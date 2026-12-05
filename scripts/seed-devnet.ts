// Seeds devnet with the fictional KOL battles from scripts/localnet-setup.ts (KOL_SPECS in localnet-lib.ts: same
// handles and calls), so LIVE has KOL battles next to the 1H BLITZ markets. The creator is the deployer
// (.keys/deployer.json), never the keeper, so the rolling logic (/api/cron/rolling, rolling-markets.ts) never counts
// them. No bets and no wallet funding: every pool starts at $0. Targets sit near the live Hermes price as in
// localnet-setup; expiries spread evenly from 6 to 24 hours (the call's "when" follows the timer); bets close at
// 80% of the timer. Each row goes to Supabase with its KOL handle + call, as localnet-setup writes it.
//   npx tsx scripts/seed-devnet.ts --dry-run      print what it would create, send nothing (from ~/fade)
//   npx tsx scripts/seed-devnet.ts                create all 6
//   npx tsx scripts/seed-devnet.ts --count 3      only the first 3 of the list
//   npx tsx scripts/seed-devnet.ts --assets BTC,SOL --hours 48-168
//                                     only those assets, expiries spread over 2 to 7 days (whole days past 48 h)
// Devnet by default (FADE_CLUSTER and RPC_URL as in scripts/common.ts). Refuses mainnet-beta, by name or by the
// RPC's genesis hash. PYTH_API_KEY (+ PYTH_HERMES_URL) and Supabase come from the environment, else
// apps/web/.env.local (never printed).
import { LAMPORTS_PER_SOL, type Connection } from "@solana/web3.js";
import {
  BET_CLOSE_FRACTION,
  MAINNET_GENESIS_HASH,
  buildCreateBattleIxs,
  fetchBattle,
  fetchConfig,
  generateSlug,
  getChainTime,
  type BattleAccount,
} from "../packages/sdk/src/index";
import { CLUSTER, RPC_URL, connection, hermesConfig, loadKeypair, run, send, sleep } from "./common";
import { KOL_SPECS, fmtTarget, hermesSpot, kolMeta, kolTarget, supabaseDb, upsertBattle } from "./localnet-lib";

/** The creator pays rent for the battle (8 + Battle::INIT_SPACE, programs/fade/src/state.rs) and its USDC vault. */
const BATTLE_BYTES = 247;
const VAULT_BYTES = 165;
const TX_FEE_LAMPORTS = 5_000;

run(async () => {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const flag = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const assets = flag("--assets")?.toUpperCase().split(",");
  const specs = assets ? KOL_SPECS.filter((s) => assets.includes(s.asset)) : KOL_SPECS;
  if (!specs.length) throw new Error(`--assets matched none of ${[...new Set(KOL_SPECS.map((s) => s.asset))].join(", ")}`);
  const count = flag("--count") ? Number(flag("--count")) : specs.length;
  if (!Number.isInteger(count) || count < 1 || count > specs.length) {
    throw new Error(`--count must be 1 to ${specs.length}`);
  }
  // The program allows 60 s to 7 days.
  const [MIN_HOURS, MAX_HOURS] = (flag("--hours") ?? "6-24").split("-").map(Number);
  if (!(Number.isInteger(MIN_HOURS) && Number.isInteger(MAX_HOURS) && MIN_HOURS >= 1 && MIN_HOURS <= MAX_HOURS && MAX_HOURS <= 168)) {
    throw new Error("--hours must be MIN-MAX whole hours, 1 to 168");
  }

  if (CLUSTER === "mainnet-beta") throw new Error("seed-devnet never runs on mainnet-beta");
  const conn = connection();
  if ((await conn.getGenesisHash()) === MAINNET_GENESIS_HASH) {
    throw new Error(`refusing: the RPC (${new URL(RPC_URL).host}) is mainnet-beta`);
  }
  const hermes = hermesConfig();
  if (!hermes) throw new Error("PYTH_API_KEY missing: targets come from Hermes");

  const deployer = loadKeypair("deployer");
  const [config, spot, now, lamports, battleRent, vaultRent] = await Promise.all([
    fetchConfig(conn),
    hermesSpot(hermes),
    getChainTime(conn),
    conn.getBalance(deployer.publicKey),
    conn.getMinimumBalanceForRentExemption(BATTLE_BYTES),
    conn.getMinimumBalanceForRentExemption(VAULT_BYTES),
  ]);
  const need = count * (battleRent + vaultRent + TX_FEE_LAMPORTS);
  const sol = (n: number) => (n / LAMPORTS_PER_SOL).toFixed(4);

  // Whole hours, evenly spaced from MIN_HOURS to MAX_HOURS in list order.
  const plan = specs.slice(0, count).map((spec, i) => {
    const spread = count === 1 ? MIN_HOURS : Math.round(MIN_HOURS + ((MAX_HOURS - MIN_HOURS) * i) / (count - 1));
    const hours = spread >= 48 ? Math.round(spread / 24) * 24 : spread;
    const target = kolTarget(spot[spec.asset], spec.move);
    const when = hours === 24 ? "by this time tomorrow" : hours >= 48 ? `in ${hours / 24} days` : `in ${hours} hours`;
    return { spec, hours, target, meta: kolMeta(spec, target, when) };
  });

  console.log(
    `${CLUSTER}: ${count} KOL battle${count === 1 ? "" : "s"}, no bets, creator = deployer ${deployer.publicKey.toBase58()} ` +
      `(holds ${sol(lamports)} SOL, rent + fees need ~${sol(need)})`,
  );
  if (dryRun) {
    for (const p of plan) {
      const secs = p.hours * 3600;
      console.log(
        `\n  ${p.spec.asset} ${p.spec.direction} $${fmtTarget(p.target)}, ${p.hours}h, @${p.spec.kol}: ` +
          `bets close ~${iso(now + Math.floor(BET_CLOSE_FRACTION * secs))}, expires ~${iso(now + secs)}\n  "${p.meta.call_text}"`,
      );
    }
    if (!config) console.log("\nno FADE config on this cluster yet: run scripts/deploy-devnet.sh and scripts/init-devnet.ts first");
    if (lamports < need) console.log(`\nthe deployer is ~${sol(need - lamports)} SOL short for a real run`);
    console.log("\ndry run: nothing sent");
    return;
  }

  if (!config) throw new Error("FADE config not found on this cluster: run scripts/deploy-devnet.sh and scripts/init-devnet.ts first");
  // All or nothing: a half-seeded feed can't be finished with --count (it always takes the list from the top).
  if (lamports < need) throw new Error(`the deployer holds ${sol(lamports)} SOL; ${count} battles need ~${sol(need)} SOL`);
  const db = supabaseDb();
  if (!db) throw new Error("Supabase not configured (NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in apps/web/.env.local)");

  const created: string[] = [];
  for (const p of plan) {
    const slug = generateSlug();
    console.log(`\n${slug}: ${p.spec.asset} ${p.spec.direction} $${fmtTarget(p.target)}, ${p.hours}h, @${p.spec.kol}`);
    await send(
      conn,
      "create (no bets)",
      await buildCreateBattleIxs({
        connection: conn,
        creator: deployer.publicKey,
        slug,
        asset: p.spec.asset,
        targetUsd: String(p.target),
        direction: p.spec.direction,
        durationSecs: p.hours * 3600,
        usdcMint: config.usdcMint,
      }),
      deployer,
    );
    const b = await readBattle(conn, slug);
    await upsertBattle(db, b, p.meta);
    created.push(
      `${slug}  ${p.spec.asset.padEnd(4)} ${p.spec.direction} $${fmtTarget(p.target)}  bets close ${iso(b.closeTs)}  ` +
        `expires ${iso(b.expiryTs)}  @${p.spec.kol}`,
    );
  }
  console.log("\nbattles (soonest expiry first):");
  for (const line of created) console.log(`  ${line}`);
});

/** The public devnet RPC is load-balanced, so a node can trail the confirmation for a moment. */
async function readBattle(conn: Connection, slug: string): Promise<BattleAccount> {
  for (let i = 0; i < 5; i++) {
    if (i) await sleep(1_000);
    const b = await fetchBattle(conn, slug);
    if (b) return b;
  }
  throw new Error(`battle ${slug} not found after create`);
}

const iso = (unixSecs: number) => new Date(unixSecs * 1000).toISOString();
