/**
 * Solscan links for the current cluster (devnet adds `?cluster=devnet`). Dev only: with
 * NEXT_PUBLIC_LOCALNET_RPC set, links go to Solana Explorer's custom cluster instead, since
 * Solscan can't see a local validator.
 */

const cluster = process.env.NEXT_PUBLIC_SOLANA_CLUSTER || "devnet";
const suffix = cluster === "mainnet-beta" || cluster === "mainnet" ? "" : `?cluster=${cluster}`;
const localRpc = process.env.NEXT_PUBLIC_LOCALNET_RPC?.trim();
const local = localRpc ? `?cluster=custom&customUrl=${encodeURIComponent(localRpc)}` : null;

/** An account page: a battle's on-chain account, its escrow vault, a wallet, or the program. */
export function solscanAccount(address: string): string {
  return local ? `https://explorer.solana.com/address/${address}${local}` : `https://solscan.io/account/${address}${suffix}`;
}

/** A transaction page (bet, claim, settlement). */
export function solscanTx(signature: string): string {
  return local ? `https://explorer.solana.com/tx/${signature}${local}` : `https://solscan.io/tx/${signature}${suffix}`;
}
