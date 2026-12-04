/** Public chain config for the browser. Empty strings mean "not provisioned yet". */

export const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID ?? "";
export const PRIVY_CLIENT_ID = process.env.NEXT_PUBLIC_PRIVY_CLIENT_ID ?? "";
export const CLUSTER = (process.env.NEXT_PUBLIC_SOLANA_CLUSTER || "devnet") as "devnet" | "mainnet" | "testnet";
export const SOLANA_CHAIN = `solana:${CLUSTER}` as const;
export const USDC_MINT = process.env.NEXT_PUBLIC_USDC_MINT ?? "";
export const PROGRAM_ID = process.env.NEXT_PUBLIC_FADE_PROGRAM_ID ?? "";
export const USDC_DECIMALS = 6;

/** Dev only: a local validator's RPC. Explorer links then use Solana Explorer's custom cluster. */
const LOCAL_RPC = process.env.NEXT_PUBLIC_LOCALNET_RPC?.trim();
/** True only in local dev against solana-test-validator. */
export const IS_LOCALNET = Boolean(LOCAL_RPC);
const EXPLORER_QS = LOCAL_RPC ? `cluster=custom&customUrl=${encodeURIComponent(LOCAL_RPC)}` : `cluster=${CLUSTER}`;

export function explorerTx(signature: string) {
  return `https://explorer.solana.com/tx/${signature}?${EXPLORER_QS}`;
}

export function explorerAddress(address: string) {
  return `https://explorer.solana.com/address/${address}?${EXPLORER_QS}`;
}
