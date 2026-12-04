import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
  type Commitment,
  type Connection,
  type Signer,
  type TransactionInstruction,
} from "@solana/web3.js";
import { utils } from "@coral-xyz/anchor";
import { FADE_ERRORS } from "./coder";

export type SignTransactionFn = (tx: VersionedTransaction) => Promise<VersionedTransaction>;
/** A Keypair, a wallet-like object, or a bare signTransaction function (pass opts.feePayer or let it default to the first signer account). */
export type TxSigner = Keypair | SignTransactionFn | { publicKey: PublicKey; signTransaction: SignTransactionFn };

export interface SendOptions {
  feePayer?: PublicKey;
  /** Extra keypairs that must also sign (e.g. a new account). */
  signers?: Signer[];
  commitment?: Extract<Commitment, "confirmed" | "finalized">;
  /** Priority fee in micro-lamports per CU (adds a ComputeBudget ix). */
  computeUnitPrice?: number;
  computeUnitLimit?: number;
  skipPreflight?: boolean;
  /** Give up after this long even if the blockhash is still valid. Default 90 s. */
  timeoutMs?: number;
  onSent?: (signature: string) => void;
}

export class TxFailedError extends Error {
  constructor(
    readonly signature: string,
    readonly err: unknown,
    readonly logs: string[] = [],
  ) {
    super(`transaction ${signature} failed: ${describeErr(err, logs)}`);
    this.name = "TxFailedError";
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function firstSigner(ixs: TransactionInstruction[]): PublicKey | undefined {
  for (const ix of ixs) for (const k of ix.keys) if (k.isSigner) return k.pubkey;
  return undefined;
}

/**
 * Build a v0 transaction, sign, send, and confirm by polling getSignatureStatuses
 * (HTTP only, no websockets). Rebroadcasts until confirmed or the blockhash expires.
 */
export async function sendAndConfirmIxs(
  connection: Connection,
  ixs: TransactionInstruction[],
  signer: TxSigner,
  opts: SendOptions = {},
): Promise<string> {
  const commitment = opts.commitment ?? "confirmed";
  const feePayer =
    opts.feePayer ??
    (signer instanceof Keypair ? signer.publicKey : typeof signer === "function" ? firstSigner(ixs) : signer.publicKey);
  if (!feePayer) throw new Error("sendAndConfirmIxs: feePayer unknown; pass opts.feePayer");

  const budget: TransactionInstruction[] = [];
  if (opts.computeUnitLimit) budget.push(ComputeBudgetProgram.setComputeUnitLimit({ units: opts.computeUnitLimit }));
  if (opts.computeUnitPrice) budget.push(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: opts.computeUnitPrice }));

  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const message = new TransactionMessage({
    payerKey: feePayer,
    recentBlockhash: blockhash,
    instructions: [...budget, ...ixs],
  }).compileToV0Message();
  let tx = new VersionedTransaction(message);
  if (opts.signers?.length) tx.sign(opts.signers);
  if (signer instanceof Keypair) tx.sign([signer]);
  else tx = await (typeof signer === "function" ? signer(tx) : signer.signTransaction(tx));

  return sendSignedAndConfirm(connection, tx, { ...opts, commitment, lastValidBlockHeight });
}

/** Send an already-signed transaction and poll until confirmed. */
export async function sendSignedAndConfirm(
  connection: Connection,
  tx: VersionedTransaction,
  opts: SendOptions & { lastValidBlockHeight?: number } = {},
): Promise<string> {
  const commitment = opts.commitment ?? "confirmed";
  const raw = tx.serialize();
  const signature = utils.bytes.bs58.encode(tx.signatures[0]);
  try {
    await connection.sendRawTransaction(raw, {
      skipPreflight: opts.skipPreflight ?? false,
      preflightCommitment: "confirmed",
      maxRetries: 0,
    });
  } catch (e) {
    const logs = (e as { logs?: string[] }).logs ?? [];
    throw new TxFailedError(signature, e, logs);
  }
  opts.onSent?.(signature);

  const deadline = Date.now() + (opts.timeoutMs ?? 90_000);
  for (let i = 1; ; i++) {
    await sleep(1_000);
    const { value } = await connection.getSignatureStatuses([signature]);
    const status = value[0];
    if (status?.err) {
      const logs = await fetchLogs(connection, signature);
      throw new TxFailedError(signature, status.err, logs);
    }
    const level = status?.confirmationStatus;
    if (level === "finalized" || (commitment === "confirmed" && level === "confirmed")) return signature;
    if (i % 3 === 0) {
      connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => undefined);
      if (opts.lastValidBlockHeight !== undefined) {
        const height = await connection.getBlockHeight("confirmed");
        if (height > opts.lastValidBlockHeight) {
          throw new TxFailedError(signature, "blockhash expired before confirmation");
        }
      }
    }
    if (Date.now() > deadline) throw new TxFailedError(signature, "confirmation timeout");
  }
}

async function fetchLogs(connection: Connection, signature: string): Promise<string[]> {
  try {
    const tx = await connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    return tx?.meta?.logMessages ?? [];
  } catch {
    return [];
  }
}

/** FADE program error from an error object or logs: {code, name, msg}, or null. */
export function parseFadeError(e: unknown): { code: number; name: string; msg: string } | null {
  const text = [
    String((e as { message?: unknown })?.message ?? e ?? ""),
    JSON.stringify((e as { err?: unknown })?.err ?? null),
    ...(((e as { logs?: string[] })?.logs ?? []) as string[]),
  ].join("\n");
  const hex = /custom program error: 0x([0-9a-f]+)/i.exec(text);
  const dec = /Error Number: (\d+)/.exec(text) ?? /"Custom":(\d+)/.exec(text);
  const code = hex ? parseInt(hex[1], 16) : dec ? Number(dec[1]) : NaN;
  const known = FADE_ERRORS[code];
  return known ? { code, ...known } : null;
}

function describeErr(err: unknown, logs: string[]): string {
  const fade = parseFadeError({ err, logs, message: err instanceof Error ? err.message : undefined });
  if (fade) return `${fade.name} (${fade.code}): ${fade.msg}`;
  if (err instanceof Error) return err.message;
  return typeof err === "string" ? err : JSON.stringify(err);
}
