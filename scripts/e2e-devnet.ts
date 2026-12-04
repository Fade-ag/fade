// End-to-end on devnet against the deployed program + config (run init-devnet first):
// 3 fresh funded wallets -> BTC battle (3 min) -> bets on both sides -> expiry -> keeper
// settleBattle -> claims -> set_kol_wallet + claim_kol_fees -> balance checks.
//   npx tsx scripts/e2e-devnet.ts             (from ~/fade)
// Env: PYTH_API_KEY (+ PYTH_HERMES_URL) enables the Hermes path (else read from apps/web/.env.local; never printed);
// E2E_DURATION_SECS, E2E_TARGET_USD override. Checks the config's price rule (window or unique) on the settle.
import { Keypair, LAMPORTS_PER_SOL, SystemProgram, type PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction } from "@solana/spl-token";
import {
  FEEDS,
  buildClaimKolFeesIxs,
  buildClaimPayoutIxs,
  buildCreateBattleIxs,
  buildPlaceBetIxs,
  buildSetKolWalletIx,
  decodePriceUpdateV2,
  fetchAllBattles,
  fetchBattle,
  fetchConfig,
  fetchPosition,
  fetchPositionsForBattle,
  finalPayout,
  formatUsd,
  generateSlug,
  getChainTime,
  parseFadeError,
  priceToNumber,
  settleBattle,
  settlementFor,
  sponsoredPriceFeedPda,
  toBaseUnits,
  usdcAta,
  type Side,
} from "../packages/sdk/src/index";
import {
  CLUSTER,
  RPC_URL,
  check,
  connection,
  hermesConfig,
  link,
  loadKeypair,
  readDeployment,
  run,
  send,
  sleep,
  tokenBalance,
} from "./common";

const DURATION_SECS = Number(process.env.E2E_DURATION_SECS ?? 180);
const START_USDC = toBaseUnits(100);

run(async () => {
  const conn = connection();
  const dep = readDeployment();
  if (!dep) throw new Error(`no deployments/${CLUSTER}.json; run scripts/init-devnet.ts first`);
  const config = await fetchConfig(conn);
  if (!config) throw new Error("config not initialized");
  const deployer = loadKeypair("deployer");
  const faucet = loadKeypair("faucet");
  const keeper = loadKeypair("keeper");
  check(config.admin.equals(deployer.publicKey), "deployer must be the config admin (set_kol_wallet)");
  const mint = config.usdcMint;
  const hermes = hermesConfig();
  console.log(`cluster ${CLUSTER} (${RPC_URL})\nmint ${mint.toBase58()}`);
  console.log(
    `price rule ${config.uniquePrice ? "unique (first update at or after expiry)" : "window"}; ` +
      `Hermes ${hermes ? `key from ${hermes.source}` : "not configured (sponsored feed only)"}`,
  );

  // 1. Fresh wallets: SOL from the deployer, tUSDC from the faucet.
  const users = { alice: Keypair.generate(), bob: Keypair.generate(), carol: Keypair.generate() };
  const kol = Keypair.generate();
  const fundIxs = [
    ...Object.values(users).map((u) =>
      SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: u.publicKey, lamports: 0.05 * LAMPORTS_PER_SOL }),
    ),
    SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: kol.publicKey, lamports: 0.01 * LAMPORTS_PER_SOL }),
  ];
  console.log("\n1. fund wallets");
  await send(conn, "SOL -> alice/bob/carol/kol", fundIxs, deployer);
  await send(
    conn,
    "mint 100 tUSDC each",
    Object.values(users).flatMap((u) => [
      createAssociatedTokenAccountIdempotentInstruction(deployer.publicKey, usdcAta(u.publicKey, mint), u.publicKey, mint),
      createMintToInstruction(mint, usdcAta(u.publicKey, mint), faucet.publicKey, START_USDC),
    ]),
    deployer,
    [faucet],
  );

  // 2. BTC battle near the current price (sponsored feed), 3 minutes.
  const pu = await sponsoredPrice(conn, sponsoredPriceFeedPda(FEEDS.BTC.feedId));
  const spot = process.env.E2E_TARGET_USD ? Number(process.env.E2E_TARGET_USD) : pu ? priceToNumber(pu.price, pu.expo) : NaN;
  check(Number.isFinite(spot), "no BTC price (sponsored account unreadable); set E2E_TARGET_USD");
  const targetUsd = Math.round(spot);
  const slug = generateSlug();
  console.log(`\n2. create battle ${slug}: BTC above ${formatUsd(targetUsd)} (spot ${formatUsd(spot)}), ${DURATION_SECS}s`);
  await send(
    conn,
    "create_battle + seed RIDE 10",
    await buildCreateBattleIxs({
      connection: conn,
      creator: users.alice.publicKey,
      slug,
      asset: "BTC",
      targetUsd,
      direction: "above",
      durationSecs: DURATION_SECS,
      seed: { side: "ride", amount: toBaseUnits(10) },
    }),
    users.alice,
  );
  let battle = await fetchBattle(conn, slug);
  check(battle, "battle not found after create");
  check(battle.kolWallet === null, "battle starts without a KOL wallet");
  check(
    battle.protocolFeeBps === config.protocolFeeBps &&
      battle.kolFeeBps === config.kolFeeBps &&
      battle.settleWindowSecs === config.settleWindowSecs &&
      battle.voidGraceSecs === config.voidGraceSecs &&
      battle.uniquePrice === config.uniquePrice,
    "battle copied the config fees, window, grace and price rule",
  );
  console.log(`  close ${new Date(battle.closeTs * 1000).toISOString()}  expiry ${new Date(battle.expiryTs * 1000).toISOString()}`);

  // 3. Bets on both sides (carol on both).
  console.log("\n3. bets");
  const bets: [keyof typeof users, Side, number][] = [
    ["bob", "fade", 20],
    ["carol", "ride", 5],
    ["carol", "fade", 3],
  ];
  for (const [name, side, usd] of bets) {
    const user = users[name];
    await send(
      conn,
      `${name} ${side.toUpperCase()} ${usd}`,
      await buildPlaceBetIxs({ connection: conn, user: user.publicKey, slug, side, amount: toBaseUnits(usd) }),
      user,
    );
  }
  battle = (await fetchBattle(conn, slug))!;
  check(battle.ridePool === toBaseUnits(15) && battle.fadePool === toBaseUnits(23), "pools 15 / 23");
  check(battle.rideCount === 2 && battle.fadeCount === 2, "counts 2 / 2");
  check((await fetchPositionsForBattle(conn, battle.address)).length === 3, "3 positions");
  check((await fetchAllBattles(conn, { status: "open" })).some((b) => b.slug === slug), "listed as open");
  console.log(`  pools RIDE ${formatUsd(battle.ridePool)} / FADE ${formatUsd(battle.fadePool)}`);

  // 4. Wait for expiry on the cluster clock, then settle with the keeper.
  for (;;) {
    const left = battle.expiryTs - (await getChainTime(conn));
    if (left <= 0) break;
    console.log(`  waiting ${left}s for expiry`);
    await sleep(Math.min(left, 30) * 1000);
  }
  console.log("\n4. settle (keeper)");
  const treasuryBefore = await tokenBalance(conn, usdcAta(config.treasury, mint));
  const res = await settleBattle({
    connection: conn,
    payer: keeper,
    slug,
    hermes: hermes ? { endpoint: hermes.endpoint, apiKey: hermes.apiKey } : undefined,
    log: (m) => console.log(`  keeper: ${m}`),
  });
  console.log(
    `  mode ${res.mode}  price update ${res.priceUpdate ?? "-"}  publish_time ${res.publishTime ?? "-"} ` +
      `(expiry ${battle.expiryTs}, prev_publish_time ${res.prevPublishTime ?? "-"})`,
  );
  for (const sig of res.signatures) console.log(`  ${"settle tx".padEnd(28)} ${link(sig)}`);

  battle = (await fetchBattle(conn, slug))!;
  console.log(
    `  status ${battle.status} outcome ${battle.outcome ?? "-"}  settle price ${formatUsd(priceToNumber(battle.settlePrice, battle.settleExpo))} vs target ${formatUsd(targetUsd)}`,
  );
  check(res.mode !== "void", "expected a two-sided settle, got void");
  if (battle.status === "settled") {
    const e = Math.min(battle.settleExpo, battle.targetExpo);
    const p = battle.settlePrice * BigInt(10) ** BigInt(battle.settleExpo - e);
    const t = battle.targetPrice * BigInt(10) ** BigInt(battle.targetExpo - e);
    check(battle.outcome === ((battle.direction === "above" ? p > t : p < t) ? "ride" : "fade"), "outcome matches price vs target");
    // Window, price rule and fees come from the battle's copy (taken at create), not the live config.
    const windowEnd = battle.expiryTs + battle.settleWindowSecs;
    check(
      battle.settlePublishTime >= battle.expiryTs && battle.settlePublishTime <= windowEnd,
      `settle publish_time ${battle.settlePublishTime} within [${battle.expiryTs}, ${windowEnd}]`,
    );
    if (battle.uniquePrice) {
      check(
        res.prevPublishTime !== undefined && res.prevPublishTime < battle.expiryTs,
        `unique rule: prev_publish_time ${res.prevPublishTime} < expiry ${battle.expiryTs} <= publish_time ${battle.settlePublishTime}`,
      );
    }
    const want = settlementFor(battle.ridePool, battle.fadePool, battle.outcome!, battle.protocolFeeBps, battle.kolFeeBps);
    check(battle.protocolFee === want.protocolFee && battle.kolFee === want.kolFee, "fee split matches SDK math");
    check(battle.payoutPool === want.payoutPool, "payout pool matches SDK math");
    const treasuryDelta = (await tokenBalance(conn, usdcAta(config.treasury, mint))) - treasuryBefore;
    check(treasuryDelta === battle.protocolFee, `treasury got the protocol fee (${treasuryDelta})`);
    console.log(`  rake: protocol ${formatUsd(battle.protocolFee, 6)} -> treasury, KOL ${formatUsd(battle.kolFee, 6)} kept in vault`);
  }

  // 5. Claims.
  console.log("\n5. claims");
  let paid = BigInt(0);
  for (const [name, user] of Object.entries(users)) {
    const pos = await fetchPosition(conn, battle.address, user.publicKey);
    check(pos, `${name} position`);
    const expected = finalPayout(battle, pos);
    const ata = usdcAta(user.publicKey, mint);
    const before = await tokenBalance(conn, ata);
    if (expected > BigInt(0)) {
      await send(conn, `${name} claim ${formatUsd(expected, 6)}`, await buildClaimPayoutIxs({ connection: conn, user: user.publicKey, slug }), user);
      const got = (await tokenBalance(conn, ata)) - before;
      check(got === expected, `${name} received ${got}, expected ${expected}`);
      check(!(await fetchPosition(conn, battle.address, user.publicKey)), `${name} position closed`);
      paid += got;
    } else {
      try {
        await send(conn, `${name} claim (loser)`, await buildClaimPayoutIxs({ connection: conn, user: user.publicKey, slug }), user);
        throw new Error(`${name} claim should have failed`);
      } catch (e) {
        check(parseFadeError(e)?.name === "NothingToClaim", `${name}: expected NothingToClaim, got ${(e as Error).message}`);
        console.log(`  ${`${name} claim`.padEnd(28)} rejected: NothingToClaim (lost)`);
      }
    }
  }

  // 6. KOL wallet + fees.
  if (battle.status === "settled") {
    console.log("\n6. KOL fees");
    await send(conn, "set_kol_wallet (admin)", [buildSetKolWalletIx({ admin: deployer.publicKey, slug, kolWallet: kol.publicKey })], deployer);
    await send(conn, "claim_kol_fees", await buildClaimKolFeesIxs({ connection: conn, kol: kol.publicKey, slugs: [slug] }), kol);
    const kolGot = await tokenBalance(conn, usdcAta(kol.publicKey, mint));
    check(kolGot === battle.kolFee, `KOL received ${kolGot}, expected ${battle.kolFee}`);
    const vault = await tokenBalance(conn, battle.vault);
    const dust = battle.payoutPool - paid;
    check(vault === dust, `vault holds only floor dust (${vault} vs ${dust})`);
    console.log(`  vault left: ${vault} base units of dust`);
  }
  console.log(`\nE2E OK: battle ${slug} ${battle.status} via ${res.mode}`);
});

async function sponsoredPrice(conn: ReturnType<typeof connection>, account: PublicKey) {
  const info = await conn.getAccountInfo(account);
  return info ? decodePriceUpdateV2(info.data) : null;
}
