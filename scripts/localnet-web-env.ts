// apps/web/.env.local values for running the web app against the local validator.
//   FADE_CLUSTER=localnet npx tsx scripts/localnet-web-env.ts           (prints the public lines)
//   FADE_CLUSTER=localnet npx tsx scripts/localnet-web-env.ts --write   (sets them plus KEEPER/FAUCET/ADMIN_SECRET_KEY
//                                                                         from .keys in apps/web/.env.local; prints names only)
// NEXT_PUBLIC_SOLANA_CLUSTER stays devnet: Privy only knows solana:devnet/mainnet/testnet, and the faucet route
// only runs on devnet. Back to devnet later: empty SOLANA_RPC_URL and NEXT_PUBLIC_LOCALNET_RPC (the server falls back to Helius devnet) and
// set NEXT_PUBLIC_USDC_MINT to the devnet mint (deployments/devnet.json).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { CLUSTER, WEB_ENV_FILE, keyPath, readDeployment, run } from "./common";
import { assertLocalnet } from "./localnet-lib";

run(async () => {
  assertLocalnet();
  const dep = readDeployment();
  if (!dep) throw new Error(`no deployments/${CLUSTER}.json; run scripts/localnet-setup.ts first`);
  const publicVars: [string, string][] = [
    ["SOLANA_RPC_URL", "http://127.0.0.1:8899"],
    // Explorer links -> Solana Explorer custom cluster (lib/explorer.ts). Clear it when going back to devnet.
    ["NEXT_PUBLIC_LOCALNET_RPC", "http://127.0.0.1:8899"],
    ["NEXT_PUBLIC_SOLANA_CLUSTER", "devnet"],
    ["NEXT_PUBLIC_FADE_PROGRAM_ID", dep.programId],
    ["NEXT_PUBLIC_USDC_MINT", dep.usdcMint],
  ];
  // The web accepts a JSON byte array or base58 (lib/server/solana.ts loadKeypair).
  const secretVars: [string, string][] = [
    ["KEEPER_SECRET_KEY", "keeper"],
    ["FAUCET_SECRET_KEY", "faucet"],
    ["ADMIN_SECRET_KEY", "deployer"],
  ].map(([name, file]) => [name, JSON.stringify(JSON.parse(readFileSync(keyPath(file), "utf8")))]);

  if (!process.argv.includes("--write")) {
    for (const [k, v] of publicVars) console.log(`${k}=${v}`);
    console.log(`# plus ${secretVars.map(([k]) => k).join(", ")} from .keys (keeper, faucet, deployer): rerun with --write`);
    return;
  }

  if (!existsSync(WEB_ENV_FILE)) throw new Error(`missing ${WEB_ENV_FILE}`);
  const lines = readFileSync(WEB_ENV_FILE, "utf8").split("\n");
  for (const [k, v] of [...publicVars, ...secretVars]) {
    const i = lines.findIndex((l) => new RegExp(`^\\s*${k}\\s*=`).test(l));
    const line = `${k}=${v}`;
    const status = i < 0 ? "added" : lines[i] === line ? "unchanged" : "set";
    if (i < 0) {
      if (lines[lines.length - 1] === "") lines.splice(lines.length - 1, 0, line);
      else lines.push(line);
    } else {
      lines[i] = line;
    }
    console.log(`${k}: ${status}`);
  }
  writeFileSync(WEB_ENV_FILE, lines.join("\n"));
  console.log(`wrote ${WEB_ENV_FILE} (restart the web dev server)`);
});
