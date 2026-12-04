// MAINNET initialize_config (called by scripts/deploy-mainnet.sh). Guarded: CONFIRM=mainnet.
// Mainnet USDC, TREASURY from env, admin = deployer (program upgrade authority), 250/250 bps,
// window 120 s, grace 86400 s, min bet 1 USDC, unique price rule (only the first Pyth update at or
// after expiry settles; the keeper needs PYTH_API_KEY for Hermes). Idempotent; writes deployments/mainnet.json.
import { PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import {
  FADE_PROGRAM_ID,
  MAINNET_USDC_MINT,
  buildInitializeConfigIx,
  configPda,
  fetchConfig,
  toBaseUnits,
  usdcAta,
} from "../packages/sdk/src/index";
import { CLUSTER, connection, keyPath, loadKeypair, loadKeypairFile, run, send, writeDeployment } from "./common";

run(async () => {
  if (process.env.CONFIRM !== "mainnet" || CLUSTER !== "mainnet-beta") {
    throw new Error("refusing: run via CONFIRM=mainnet bash scripts/deploy-mainnet.sh");
  }
  if (!process.env.TREASURY) throw new Error("TREASURY is required");
  const treasury = new PublicKey(process.env.TREASURY);
  const deployer = loadKeypairFile(process.env.DEPLOYER_KEYPAIR || keyPath("deployer"));
  const keeper = loadKeypair("keeper");
  const conn = connection();
  if ((await conn.getGenesisHash()) !== "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d") throw new Error("RPC is not mainnet-beta");

  const ata = usdcAta(treasury, MAINNET_USDC_MINT);
  if (!(await conn.getAccountInfo(ata))) {
    await send(
      conn,
      "create treasury USDC ATA",
      [createAssociatedTokenAccountIdempotentInstruction(deployer.publicKey, ata, treasury, MAINNET_USDC_MINT)],
      deployer,
    );
  }
  let config = await fetchConfig(conn);
  if (!config) {
    await send(
      conn,
      "initialize_config",
      [
        buildInitializeConfigIx({
          admin: deployer.publicKey,
          treasury,
          usdcMint: MAINNET_USDC_MINT,
          protocolFeeBps: 250,
          kolFeeBps: 250,
          settleWindowSecs: 120,
          voidGraceSecs: 86_400,
          minBet: toBaseUnits(1),
          uniquePrice: true,
        }),
      ],
      deployer,
    );
    config = await fetchConfig(conn);
  }
  if (!config) throw new Error("config missing after initialize_config");
  console.log(`config ${configPda().toBase58()} admin ${config.admin.toBase58()} treasury ${config.treasury.toBase58()}`);
  if (!config.uniquePrice) console.warn("WARNING: config.unique_price is false (window rule); set it with update_config");
  const path = writeDeployment({
    cluster: "mainnet-beta",
    programId: FADE_PROGRAM_ID.toBase58(),
    config: configPda().toBase58(),
    usdcMint: config.usdcMint.toBase58(),
    treasury: config.treasury.toBase58(),
    treasuryUsdcAta: usdcAta(config.treasury, config.usdcMint).toBase58(),
    admin: config.admin.toBase58(),
    faucet: "",
    keeper: keeper.publicKey.toBase58(),
  });
  console.log(`wrote ${path}. Fund the keeper ${keeper.publicKey.toBase58()} with SOL for settle fees.`);
});
