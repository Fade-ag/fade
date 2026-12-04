// Shared helpers for the devnet/mainnet scripts. Run scripts from ~/fade with `npx tsx scripts/<name>.ts`.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Connection, Keypair, type PublicKey, type Signer, type TransactionInstruction } from "@solana/web3.js";
import { explorerTxUrl, sendAndConfirmIxs, type Cluster } from "../packages/sdk/src/index";

export const ROOT = process.cwd();
if (!existsSync(join(ROOT, ".keys")) || !existsSync(join(ROOT, "packages/sdk"))) {
  throw new Error(`run from the repo root (~/fade); cwd is ${ROOT}`);
}

/** FADE_CLUSTER=devnet|localnet|mainnet-beta (default devnet). Picks the deployments file and explorer links. */
export const CLUSTER = (process.env.FADE_CLUSTER ?? "devnet") as Cluster;
const DEFAULT_RPC: Record<Cluster, string> = {
  devnet: "https://api.devnet.solana.com",
  localnet: "http://127.0.0.1:8899",
  "mainnet-beta": "https://api.mainnet-beta.solana.com",
};
/** RPC_URL overrides the cluster default (e.g. a Helius devnet URL). */
export const RPC_URL = process.env.RPC_URL || DEFAULT_RPC[CLUSTER];

export function connection(): Connection {
  return new Connection(RPC_URL, { commitment: "confirmed", disableRetryOnRateLimit: false });
}

export function keyPath(name: string): string {
  return join(ROOT, ".keys", `${name}.json`);
}

/** Loads .keys/<name>.json. Secret keys are never printed. */
export function loadKeypair(name: string): Keypair {
  return loadKeypairFile(keyPath(name));
}

export function loadKeypairFile(path: string): Keypair {
  if (!existsSync(path)) throw new Error(`missing keypair ${path}`);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8")) as number[]));
}

export interface Deployment {
  cluster: Cluster;
  programId: string;
  config: string;
  usdcMint: string;
  treasury: string;
  treasuryUsdcAta: string;
  admin: string;
  faucet: string;
  keeper: string;
}

export function deploymentPath(cluster: Cluster = CLUSTER): string {
  return join(ROOT, "deployments", `${cluster === "mainnet-beta" ? "mainnet" : cluster}.json`);
}

export function readDeployment(cluster: Cluster = CLUSTER): Deployment | null {
  const path = deploymentPath(cluster);
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Deployment) : null;
}

export function writeDeployment(d: Deployment): string {
  const path = deploymentPath(d.cluster);
  mkdirSync(join(ROOT, "deployments"), { recursive: true });
  writeFileSync(path, `${JSON.stringify(d, null, 2)}\n`);
  return path;
}

export function link(sig: string): string {
  return explorerTxUrl(sig, CLUSTER);
}

/** Send + confirm, printing `label  <explorer link>`. */
export async function send(
  conn: Connection,
  label: string,
  ixs: TransactionInstruction[],
  payer: Keypair,
  signers: Signer[] = [],
): Promise<string> {
  const sig = await sendAndConfirmIxs(conn, ixs, payer, { signers });
  console.log(`  ${label.padEnd(28)} ${link(sig)}`);
  return sig;
}

export async function tokenBalance(conn: Connection, account: PublicKey): Promise<bigint> {
  try {
    const { value } = await conn.getTokenAccountBalance(account, "confirmed");
    return BigInt(value.amount);
  } catch {
    return BigInt(0);
  }
}

export const WEB_ENV_FILE = join(ROOT, "apps/web/.env.local");

/** apps/web/.env.local as name -> value (empty when the file is missing). Values are never printed. */
export function webEnvLocal(): Map<string, string> {
  const vars = new Map<string, string>();
  if (!existsSync(WEB_ENV_FILE)) return vars;
  for (const line of readFileSync(WEB_ENV_FILE, "utf8").split("\n")) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) vars.set(m[1], m[2].replace(/^["']|["']$/g, ""));
  }
  return vars;
}

/**
 * Hermes settings for the keeper: PYTH_API_KEY / PYTH_HERMES_URL from the environment, else from
 * apps/web/.env.local (the web app's keeper uses the same pair). Values are never printed.
 */
export function hermesConfig(): { endpoint: string; apiKey: string; source: string } | null {
  let apiKey = process.env.PYTH_API_KEY;
  let endpoint = process.env.PYTH_HERMES_URL;
  let source = "environment";
  if (!apiKey) {
    const vars = webEnvLocal();
    apiKey = vars.get("PYTH_API_KEY");
    endpoint = endpoint || vars.get("PYTH_HERMES_URL");
    source = "apps/web/.env.local";
  }
  if (!apiKey) return null;
  return { endpoint: endpoint || "https://hermes.pyth.network", apiKey, source };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`CHECK FAILED: ${msg}`);
}

export function run(main: () => Promise<void>): void {
  main().then(
    () => process.exit(0),
    (e) => {
      console.error(e instanceof Error ? e.message : e);
      process.exit(1);
    },
  );
}
