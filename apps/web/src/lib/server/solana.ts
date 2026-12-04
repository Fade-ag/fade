import {
  Connection,
  Keypair,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
  type Commitment,
  type Signer,
  type TransactionInstruction,
} from "@solana/web3.js";
import bs58 from "bs58";
import { env, requireEnv } from "./env";
import { HttpError } from "./errors";
import { describeError } from "./http";

/** RPC endpoint: SOLANA_RPC_URL, else Helius devnet with HELIUS_API_KEY. Never sent to clients. */
export function rpcUrl(): string {
  const custom = env("SOLANA_RPC_URL");
  if (custom) return custom;
  const key = env("HELIUS_API_KEY");
  if (!key) throw new HttpError(503, "SOLANA_RPC_URL or HELIUS_API_KEY is not configured");
  return `https://devnet.helius-rpc.com/?api-key=${key}`;
}

let cached: { url: string; conn: Connection } | null = null;

export function solanaConnection(commitment: Commitment = "confirmed"): Connection {
  const url = rpcUrl();
  if (!cached || cached.url !== url || cached.conn.commitment !== commitment) {
    cached = { url, conn: new Connection(url, { commitment, disableRetryOnRateLimit: false }) };
  }
  return cached.conn;
}

export type KeyEnv = "KEEPER_SECRET_KEY" | "FAUCET_SECRET_KEY" | "ADMIN_SECRET_KEY";

const keypairs = new Map<KeyEnv, { raw: string; kp: Keypair }>();

/** Base58 (or JSON byte array) 64-byte secret key from env. Errors never include the value. */
export function loadKeypair(name: KeyEnv): Keypair {
  const raw = requireEnv(name);
  const hit = keypairs.get(name);
  if (hit && hit.raw === raw) return hit.kp;
  let bytes: Uint8Array;
  try {
    bytes = raw.startsWith("[") ? Uint8Array.from(JSON.parse(raw) as number[]) : bs58.decode(raw);
  } catch {
    throw new HttpError(500, `${name} is not a valid base58 secret key`);
  }
  if (bytes.length !== 64) throw new HttpError(500, `${name} must decode to 64 bytes`);
  const kp = Keypair.fromSecretKey(bytes);
  keypairs.set(name, { raw, kp });
  return kp;
}

export const keeperKeypair = () => loadKeypair("KEEPER_SECRET_KEY");
export const faucetKeypair = () => loadKeypair("FAUCET_SECRET_KEY");
export const adminKeypair = () => loadKeypair("ADMIN_SECRET_KEY");

export function parsePubkey(value: string): PublicKey | null {
  try {
    return new PublicKey(value);
  } catch {
    return null;
  }
}

export function envPubkey(name: "NEXT_PUBLIC_FADE_PROGRAM_ID" | "NEXT_PUBLIC_USDC_MINT"): PublicKey {
  const pk = parsePubkey(requireEnv(name));
  if (!pk) throw new HttpError(500, `${name} is not a valid public key`);
  return pk;
}

export const usdcMint = () => envPubkey("NEXT_PUBLIC_USDC_MINT");

export const DEFAULT_PUBKEY = PublicKey.default.toBase58();

/** `.catch(rpcFailed)` on RPC reads: logs the cause (redacted) and answers 502 instead of 500. */
export function rpcFailed(e: unknown): never {
  if (e instanceof HttpError) throw e;
  console.error(`[solana] rpc: ${describeError(e)}`);
  throw new HttpError(502, "solana rpc unavailable");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Signs, sends and confirms by polling (no websockets, so it works on serverless).
 * Rebroadcasts every 2s until confirmed or the blockhash expires.
 */
export async function sendIxs(
  conn: Connection,
  ixs: TransactionInstruction[],
  payer: Signer,
  extraSigners: Signer[] = [],
  { timeoutMs = 45_000 }: { timeoutMs?: number } = {},
): Promise<string> {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const msg = new TransactionMessage({
    payerKey: payer.publicKey,
    recentBlockhash: blockhash,
    instructions: ixs,
  }).compileToV0Message();
  const tx = new VersionedTransaction(msg);
  tx.sign([payer, ...extraSigners]);
  const raw = tx.serialize();
  const signature = await conn.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 0, preflightCommitment: "confirmed" });

  const deadline = Date.now() + timeoutMs;
  let lastSend = Date.now();
  while (Date.now() < deadline) {
    await sleep(800);
    const { value } = await conn.getSignatureStatuses([signature]);
    const st = value[0];
    if (st?.err) throw new Error(`transaction failed: ${JSON.stringify(st.err)}`);
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return signature;
    if (Date.now() - lastSend > 2_000) {
      if ((await conn.getBlockHeight("confirmed")) > lastValidBlockHeight) break;
      await conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
      lastSend = Date.now();
    }
  }
  throw new Error(`transaction not confirmed: ${signature}`);
}
