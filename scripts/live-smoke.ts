// Judge-path smoke test against the deployed site on devnet. Wallet A claims from the live faucet (/api/faucet:
// test USDC + a SOL top-up), passes some of each to wallet B, then A bets RIDE and B bets FADE on one open battle.
// The live keeper (pg_cron -> /api/keeper/settle) settles it after expiry; rerun with --claim to collect.
// The two wallets are kept in .keys/smoke-a.json and .keys/smoke-b.json (git-ignored) so --claim can find them.
//   npx tsx scripts/live-smoke.ts --slug K7PokXow                faucet, fund B, bet both sides (from ~/fade)
//   npx tsx scripts/live-smoke.ts --slug K7PokXow --claim        after settlement: claim for both wallets
// Env: SITE (default https://fade-ag.vercel.app), FADE_CLUSTER / RPC_URL as in scripts/common.ts. Devnet only.
import { existsSync, writeFileSync } from "node:fs";
import { Keypair, LAMPORTS_PER_SOL, SystemProgram } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction } from "@solana/spl-token";
import {
  battlePda,
  buildClaimPayoutIxs,
  buildPlaceBetIxs,
  fetchBattle,
  fetchConfig,
  fetchPosition,
  fromBaseUnits,
  toBaseUnits,
  usdcAta,
} from "../packages/sdk/src/index";
import { CLUSTER, connection, keyPath, loadKeypair, run, send, sleep, tokenBalance } from "./common";

const SITE = process.env.SITE ?? "https://fade-ag.vercel.app";
const STAKE = 10; // tUSDC per side
const B_USDC = 100;
const B_SOL = 0.006;

function wallet(name: string): Keypair {
  if (!existsSync(keyPath(name))) {
    writeFileSync(keyPath(name), JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600 });
  }
  return loadKeypair(name);
}

run(async () => {
  if (CLUSTER !== "devnet") throw new Error("live-smoke runs on devnet only");
  const args = process.argv.slice(2);
  const slug = args[args.indexOf("--slug") + 1];
  if (!args.includes("--slug") || !slug) throw new Error("--slug <battle slug> is required");
  const conn = connection();
  const config = await fetchConfig(conn);
  if (!config) throw new Error("no FADE config on devnet");
  const mint = config.usdcMint;
  const a = wallet("smoke-a");
  const b = wallet("smoke-b");
  const usdc = async (k: Keypair) => fromBaseUnits(await tokenBalance(conn, usdcAta(k.publicKey, mint)));
  const sol = async (k: Keypair) => (await conn.getBalance(k.publicKey)) / LAMPORTS_PER_SOL;
  const show = async () => {
    for (const [n, k] of [["A", a], ["B", b]] as const) {
      console.log(`  ${n} ${k.publicKey.toBase58()}  ${(await usdc(k)).toFixed(2)} tUSDC  ${(await sol(k)).toFixed(4)} SOL`);
    }
  };

  if (args.includes("--claim")) {
    const battle = await fetchBattle(conn, slug);
    if (!battle) throw new Error(`battle ${slug} not found`);
    console.log(`${slug}: ${battle.status}${battle.outcome ? `, ${battle.outcome.toUpperCase()} won` : ""}`);
    if (battle.status === "open") return console.log("not settled yet: the keeper settles within a minute or two of expiry");
    for (const [n, k] of [["A", a], ["B", b]] as const) {
      const pos = await fetchPosition(conn, battlePda(slug), k.publicKey);
      if (!pos || pos.claimed) continue;
      const won = battle.status === "void" || (battle.outcome === "ride" ? pos.rideAmount : pos.fadeAmount) > BigInt(0);
      if (won) await send(conn, `claim ${n}`, await buildClaimPayoutIxs({ connection: conn, user: k.publicKey, slug }), k);
      else console.log(`  ${n} lost, nothing to claim`);
    }
    return show();
  }

  // 1. The live faucet, exactly as the app calls it.
  if ((await usdc(a)) < STAKE + B_USDC) {
    const r = await fetch(`${SITE}/api/faucet`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: a.publicKey.toBase58() }),
    });
    const body = await r.text();
    console.log(`faucet ${r.status} ${body.slice(0, 300)}`);
    if (!r.ok) throw new Error("faucet failed");
    for (let i = 0; i < 20 && (await usdc(a)) < STAKE + B_USDC; i++) await sleep(1500);
  }
  // 2. Wallet B gets its stake and fee SOL from A (the faucet tops up one new wallet at a time).
  if ((await usdc(b)) < STAKE) {
    await send(
      conn,
      "fund B from A",
      [
        SystemProgram.transfer({ fromPubkey: a.publicKey, toPubkey: b.publicKey, lamports: Math.round(B_SOL * LAMPORTS_PER_SOL) }),
        createAssociatedTokenAccountIdempotentInstruction(a.publicKey, usdcAta(b.publicKey, mint), b.publicKey, mint),
        createTransferInstruction(usdcAta(a.publicKey, mint), usdcAta(b.publicKey, mint), a.publicKey, toBaseUnits(B_USDC)),
      ],
      a,
    );
  }
  // 3. One bet per side, skipped if that wallet already holds a position.
  for (const [n, k, side] of [["A", a, "ride"], ["B", b, "fade"]] as const) {
    if (await fetchPosition(conn, battlePda(slug), k.publicKey)) {
      console.log(`  ${n} already has a position`);
      continue;
    }
    const ixs = await buildPlaceBetIxs({ connection: conn, user: k.publicKey, slug, side, amount: toBaseUnits(STAKE), usdcMint: mint });
    await send(conn, `${n} ${side.toUpperCase()} ${STAKE} tUSDC`, ixs, k);
  }
  const battle = await fetchBattle(conn, slug);
  if (battle) {
    console.log(
      `${slug}: RIDE ${fromBaseUnits(battle.ridePool)} / FADE ${fromBaseUnits(battle.fadePool)} tUSDC, ` +
        `expires ${new Date(battle.expiryTs * 1000).toISOString()}`,
    );
  }
  await show();
});
