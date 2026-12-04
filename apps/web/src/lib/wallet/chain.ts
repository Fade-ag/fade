import "./polyfill";
import {
  Connection,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
  type AddressLookupTableAccount,
  type Signer,
  type TransactionInstruction,
} from "@solana/web3.js";
import { parseFadeError } from "@fade/sdk";
import { USDC_DECIMALS, USDC_MINT } from "./config";

/**
 * Browser chain access. Everything goes through the same-origin RPC proxy (/api/rpc),
 * which has no websockets, so confirmation polls getSignatureStatuses.
 */

let connection: Connection | null = null;

export function rpc(): Connection {
  if (typeof window === "undefined") throw new Error("rpc() is browser-only");
  connection ??= new Connection(`${window.location.origin}/api/rpc`, {
    commitment: "confirmed",
    disableRetryOnRateLimit: true,
  });
  return connection;
}

export class TxError extends Error {
  constructor(
    public label: string,
    public detail?: unknown,
  ) {
    super(label);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Poll until the signature is confirmed, fails, or its blockhash expires. */
export async function confirmByPolling(
  conn: Connection,
  signature: string,
  lastValidBlockHeight: number,
  timeoutMs = 75_000,
) {
  const started = performance.now();
  for (let i = 1; performance.now() - started < timeoutMs; i++) {
    const { value } = await conn.getSignatureStatuses([signature]);
    const status = value[0];
    if (status?.err) throw new TxError("TX FAILED", status.err);
    if (status && (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")) return;
    if (i % 5 === 0) {
      const height = await conn.getBlockHeight("confirmed");
      if (height > lastValidBlockHeight) throw new TxError("TX EXPIRED");
    }
    await sleep(i < 8 ? 500 : 1200);
  }
  throw new TxError("TX TIMEOUT");
}

export type SignTx = (serialized: Uint8Array) => Promise<Uint8Array>;

/** Build a v0 transaction, have the wallet sign it, send via the proxy, confirm by polling. */
export async function sendInstructions({
  ixs,
  payer,
  signTx,
  signers,
  lookupTables,
  onSigned,
}: {
  ixs: TransactionInstruction[];
  payer: string;
  signTx: SignTx;
  signers?: Signer[];
  lookupTables?: AddressLookupTableAccount[];
  onSigned?: () => void;
}): Promise<string> {
  const conn = rpc();
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const message = new TransactionMessage({
    payerKey: new PublicKey(payer),
    recentBlockhash: blockhash,
    instructions: ixs,
  }).compileToV0Message(lookupTables);
  const tx = new VersionedTransaction(message);
  if (signers?.length) tx.sign(signers);
  const signed = await signTx(tx.serialize());
  onSigned?.();
  const signature = await conn.sendRawTransaction(signed, {
    skipPreflight: false,
    preflightCommitment: "confirmed",
    maxRetries: 5,
  });
  await confirmByPolling(conn, signature, lastValidBlockHeight);
  return signature;
}

/** SOL and tUSDC balances in human units. null = unknown (RPC or mint not available). */
export async function fetchBalances(owner: string): Promise<{ sol: number | null; usdc: number | null }> {
  const conn = rpc();
  const ownerKey = new PublicKey(owner);
  const sol = conn
    .getBalance(ownerKey, "confirmed")
    .then((l) => l / 1e9)
    .catch(() => null);
  const usdc = USDC_MINT
    ? conn
        .getParsedTokenAccountsByOwner(ownerKey, { mint: new PublicKey(USDC_MINT) }, "confirmed")
        .then(({ value }) =>
          value.reduce((sum, acc) => {
            const amount = (acc.account.data as { parsed?: { info?: { tokenAmount?: { amount?: string } } } })
              .parsed?.info?.tokenAmount?.amount;
            return sum + (amount ? Number(amount) / 10 ** USDC_DECIMALS : 0);
          }, 0),
        )
        .catch(() => null)
    : Promise.resolve(null);
  const [s, u] = await Promise.all([sol, usdc]);
  return { sol: s, usdc: u };
}

/** FADE program errors (packages/sdk idl) → short labels. */
const PROGRAM_ERRORS: [number, string, string][] = [
  [6004, "Paused", "PAUSED"],
  [6012, "BattleNotOpen", "BATTLE CLOSED"],
  [6013, "BettingClosed", "BETS CLOSED"],
  [6014, "BetTooSmall", "BET TOO SMALL"],
  [6026, "AlreadyClaimed", "ALREADY CLAIMED"],
  [6027, "NothingToClaim", "NOTHING TO CLAIM"],
  [6030, "NotKolWallet", "NOT YOUR KOL WALLET"],
  [6031, "BattleNotSettled", "NOT SETTLED YET"],
  [6032, "KolFeesAlreadyClaimed", "ALREADY CLAIMED"],
  [6033, "NoKolFees", "NO FEES"],
];

/** "BettingClosed" -> "BETTING CLOSED" for program errors without a hand-written label. */
function words(name: string) {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toUpperCase();
}

/** Short, on-brand label for a failed wallet/tx flow. */
export function txErrorLabel(e: unknown): string {
  // Program errors first: preflight logs, or the err of a tx that failed onchain.
  const fade = parseFadeError(e instanceof TxError ? { err: e.detail, message: e.message } : e);
  if (fade) return PROGRAM_ERRORS.find(([n]) => n === fade.code)?.[2] ?? words(fade.name);
  if (e instanceof TxError) return e.label;
  const text = [
    e instanceof Error ? e.message : String(e ?? ""),
    ...((e as { logs?: string[] } | null)?.logs ?? []),
  ]
    .join(" ")
    .toLowerCase();
  if (/user rejected|rejected the request|user denied|user cancel|user exited|exited the|request cancelled|request canceled/.test(text))
    return "CANCELLED";
  const code = PROGRAM_ERRORS.find(([n, name]) => text.includes(`0x${n.toString(16)}`) || text.includes(name.toLowerCase()));
  if (code) return code[2];
  if (/insufficient lamports|no record of a prior credit|insufficient funds for fee/.test(text)) return "NEED DEVNET SOL";
  if (/insufficient funds/.test(text)) return "NOT ENOUGH tUSDC";
  if (/blockhash not found|block height exceeded|expired/.test(text)) return "TX EXPIRED · RETRY";
  if (/betting ?closed|bets ?closed/.test(text)) return "BETS CLOSED";
  return "TX FAILED";
}
