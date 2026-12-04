// Idempotent devnet setup: tUSDC mint, treasury USDC ATA, initialize_config, keeper SOL,
// then deployments/devnet.json (public addresses only).
//   npx tsx scripts/init-devnet.ts            (from ~/fade, after scripts/deploy-devnet.sh)
// FADE_CLUSTER=localnet does the same against the local validator (scripts/localnet-setup.ts calls initCluster).
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import {
  MINT_SIZE,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMint2Instruction,
  getMint,
} from "@solana/spl-token";
import {
  FADE_PROGRAM_ID,
  USDC_DECIMALS,
  buildInitializeConfigIx,
  configPda,
  fetchConfig,
  toBaseUnits,
  usdcAta,
} from "../packages/sdk/src/index";
import {
  CLUSTER,
  RPC_URL,
  connection,
  loadKeypair,
  readDeployment,
  run,
  send,
  writeDeployment,
  type Deployment,
} from "./common";

const CONFIG = {
  protocolFeeBps: 250,
  kolFeeBps: 250,
  settleWindowSecs: 120,
  voidGraceSecs: 86_400,
  minBet: toBaseUnits(1),
  // Window mode: any update in [expiry, expiry + 120 s] settles, so BTC/SOL keep settling free
  // from the sponsored feeds without a Hermes key. Mainnet uses true (scripts/init-mainnet.ts).
  uniquePrice: false,
};
const KEEPER_TARGET_SOL = 0.5;

/** Mint, treasury ATA, config, keeper SOL; writes and returns deployments/<cluster>.json. */
export async function initCluster(): Promise<Deployment> {
  if (CLUSTER === "mainnet-beta") throw new Error("init-devnet creates a test mint; use scripts/deploy-mainnet.sh for mainnet");
  const conn = connection();
  const deployer = loadKeypair("deployer");
  const faucet = loadKeypair("faucet");
  const treasury = loadKeypair("treasury");
  const keeper = loadKeypair("keeper");
  console.log(`cluster ${CLUSTER} (${RPC_URL})\nprogram ${FADE_PROGRAM_ID.toBase58()}`);

  const program = await conn.getAccountInfo(FADE_PROGRAM_ID);
  if (!program?.executable) throw new Error("program not deployed; run scripts/deploy-devnet.sh first");

  // 1. tUSDC mint: the config's mint if initialized, else the recorded one, else a new mint.
  const existing = await fetchConfig(conn);
  let usdcMint = existing?.usdcMint ?? null;
  const recorded = readDeployment()?.usdcMint;
  if (!usdcMint && recorded && (await conn.getAccountInfo(new PublicKey(recorded)))) usdcMint = new PublicKey(recorded);
  if (usdcMint) {
    const mint = await getMint(conn, usdcMint);
    console.log(`tUSDC mint ${usdcMint.toBase58()} (exists, ${mint.decimals} dp)`);
  } else {
    const mintKp = Keypair.generate();
    const rent = await conn.getMinimumBalanceForRentExemption(MINT_SIZE);
    await send(
      conn,
      "create tUSDC mint",
      [
        SystemProgram.createAccount({
          fromPubkey: deployer.publicKey,
          newAccountPubkey: mintKp.publicKey,
          lamports: rent,
          space: MINT_SIZE,
          programId: TOKEN_PROGRAM_ID,
        }),
        createInitializeMint2Instruction(mintKp.publicKey, USDC_DECIMALS, faucet.publicKey, null, TOKEN_PROGRAM_ID),
      ],
      deployer,
      [mintKp],
    );
    usdcMint = mintKp.publicKey;
    console.log(`tUSDC mint ${usdcMint.toBase58()} (new, authority faucet ${faucet.publicKey.toBase58()})`);
  }

  // 2. Treasury USDC ATA (settle_battle pays the protocol fee into it).
  const treasuryAta = usdcAta(treasury.publicKey, usdcMint);
  if (!(await conn.getAccountInfo(treasuryAta))) {
    await send(
      conn,
      "create treasury ATA",
      [createAssociatedTokenAccountIdempotentInstruction(deployer.publicKey, treasuryAta, treasury.publicKey, usdcMint)],
      deployer,
    );
  }
  console.log(`treasury ${treasury.publicKey.toBase58()} ATA ${treasuryAta.toBase58()}`);

  // 3. Config (signer must be the program upgrade authority = deployer).
  if (existing) {
    const same =
      existing.admin.equals(deployer.publicKey) &&
      existing.treasury.equals(treasury.publicKey) &&
      existing.protocolFeeBps === CONFIG.protocolFeeBps &&
      existing.kolFeeBps === CONFIG.kolFeeBps &&
      existing.settleWindowSecs === CONFIG.settleWindowSecs &&
      existing.voidGraceSecs === CONFIG.voidGraceSecs &&
      existing.minBet === CONFIG.minBet &&
      existing.uniquePrice === CONFIG.uniquePrice;
    console.log(`config ${configPda().toBase58()} (exists${same ? "" : ", differs from defaults: left unchanged"})`);
  } else {
    await send(
      conn,
      "initialize_config",
      [
        buildInitializeConfigIx({
          admin: deployer.publicKey,
          treasury: treasury.publicKey,
          usdcMint,
          ...CONFIG,
        }),
      ],
      deployer,
    );
    console.log(`config ${configPda().toBase58()} (initialized)`);
  }
  const live = await fetchConfig(conn);
  if (live) {
    console.log(
      `  fees ${live.protocolFeeBps}+${live.kolFeeBps} bps, window ${live.settleWindowSecs}s, grace ${live.voidGraceSecs}s, ` +
        `price rule ${live.uniquePrice ? "unique (first update at or after expiry)" : "window"}`,
    );
  }

  // 4. Keeper SOL for settle/void fees.
  const keeperBal = await conn.getBalance(keeper.publicKey);
  if (keeperBal < (KEEPER_TARGET_SOL / 2) * LAMPORTS_PER_SOL) {
    const lamports = Math.round(KEEPER_TARGET_SOL * LAMPORTS_PER_SOL) - keeperBal;
    await send(
      conn,
      `fund keeper ${(lamports / LAMPORTS_PER_SOL).toFixed(3)} SOL`,
      [SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: keeper.publicKey, lamports })],
      deployer,
    );
  }
  console.log(`keeper ${keeper.publicKey.toBase58()} ${((await conn.getBalance(keeper.publicKey)) / LAMPORTS_PER_SOL).toFixed(3)} SOL`);

  // Record what is onchain (admin/treasury may have been changed via update_config).
  const config = await fetchConfig(conn);
  if (!config) throw new Error("config missing after initialize_config");
  const deployment: Deployment = {
    cluster: CLUSTER,
    programId: FADE_PROGRAM_ID.toBase58(),
    config: configPda().toBase58(),
    usdcMint: config.usdcMint.toBase58(),
    treasury: config.treasury.toBase58(),
    treasuryUsdcAta: usdcAta(config.treasury, config.usdcMint).toBase58(),
    admin: config.admin.toBase58(),
    faucet: faucet.publicKey.toBase58(),
    keeper: keeper.publicKey.toBase58(),
  };
  console.log(`wrote ${writeDeployment(deployment)}`);
  return deployment;
}

// Run when executed directly (not when imported by localnet-setup.ts).
if (/init-devnet\.ts$/.test(process.argv[1] ?? "")) {
  run(async () => {
    await initCluster();
  });
}
