import { PublicKey } from "@solana/web3.js";
import IDL_JSON from "./idl/fade.json";

// Env reads use the literal `process.env.NEXT_PUBLIC_*` form so Next.js can inline
// them in browser bundles. The try/catch covers runtimes without `process`.
function envProgramId(): string | undefined {
  try {
    return process.env.NEXT_PUBLIC_FADE_PROGRAM_ID || undefined;
  } catch {
    return undefined;
  }
}
function envUsdcMint(): string | undefined {
  try {
    return process.env.NEXT_PUBLIC_USDC_MINT || undefined;
  } catch {
    return undefined;
  }
}
function envCluster(): string | undefined {
  try {
    return process.env.NEXT_PUBLIC_SOLANA_CLUSTER || undefined;
  } catch {
    return undefined;
  }
}

function envKey(name: string, value: string | undefined): PublicKey | null {
  if (!value) return null;
  try {
    return new PublicKey(value);
  } catch {
    throw new Error(`${name} is not a valid public key: "${value}"`);
  }
}

/** The program address from the IDL, overridable with NEXT_PUBLIC_FADE_PROGRAM_ID. */
export const FADE_PROGRAM_ID: PublicKey =
  envKey("NEXT_PUBLIC_FADE_PROGRAM_ID", envProgramId()) ?? new PublicKey(IDL_JSON.address);

/** Pyth Solana Receiver (owner of every PriceUpdateV2 account the program accepts). Same on all clusters. */
export const PYTH_RECEIVER_PROGRAM_ID = new PublicKey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
/** Pyth push oracle: owns the PDAs of the sponsored price feed accounts (updates are written by the receiver). */
export const PYTH_PUSH_ORACLE_PROGRAM_ID = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
export const BPF_LOADER_UPGRADEABLE_PROGRAM_ID = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");

export const USDC_DECIMALS = 6;
export const MAINNET_USDC_MINT = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
/** NEXT_PUBLIC_USDC_MINT if set, else null (builders then read the mint from the onchain config). */
export const ENV_USDC_MINT: PublicKey | null = envKey("NEXT_PUBLIC_USDC_MINT", envUsdcMint());

/** getGenesisHash() on mainnet-beta: guards that must never create real-money state check the RPC against it. */
export const MAINNET_GENESIS_HASH = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

export type Cluster = "devnet" | "mainnet-beta" | "localnet";
export const SOLANA_CLUSTER: Cluster = (() => {
  const c = envCluster();
  if (c === "mainnet" || c === "mainnet-beta") return "mainnet-beta";
  if (c === "localnet" || c === "localhost") return "localnet";
  return "devnet";
})();

/**
 * Pyth price feeds. Ids verified against Pyth's official feed list (Hermes
 * /v2/price_feeds + Benchmarks); every one publishes at expo -8.
 */
export const FEEDS = {
  BTC: {
    symbol: "BTC",
    name: "Bitcoin",
    feedId: "0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
    expo: -8,
  },
  ETH: {
    symbol: "ETH",
    name: "Ethereum",
    feedId: "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    expo: -8,
  },
  SOL: {
    symbol: "SOL",
    name: "Solana",
    feedId: "0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
    expo: -8,
  },
  HYPE: {
    symbol: "HYPE",
    name: "Hyperliquid",
    feedId: "0x4279e31cc369bbcc2faf022b382b080e32a8e689ff20fbc530d2a603eb6cd98b",
    expo: -8,
  },
  DOGE: {
    symbol: "DOGE",
    name: "Dogecoin",
    feedId: "0xdcef50dd0a4cd2dcc17e45df1676dcb336a11a61c69df7a0299b0150c672d25c",
    expo: -8,
  },
} as const;

export type Asset = keyof typeof FEEDS;
export type Feed = (typeof FEEDS)[Asset];
export const ASSETS = Object.keys(FEEDS) as Asset[];

export const DURATIONS = { "1H": 3600, "4H": 14400, "12H": 43200, "24H": 86400 } as const;
export type DurationLabel = keyof typeof DURATIONS;

/** Betting closes at created + floor(0.8 x duration). */
export const BET_CLOSE_FRACTION = 0.8;

/** Default total rake (protocol 250 + KOL 250 bps) for the math helpers' optional feeBps. */
export const DEFAULT_FEE_BPS = 500;
export const BPS_DENOMINATOR = 10_000;

/** Onchain limits (mirrors programs/fade/src/constants.rs). */
export const SLUG_REGEX = /^[A-Za-z0-9]{4,16}$/;
export const MIN_BATTLE_DURATION_SECS = 60;
export const MAX_BATTLE_DURATION_SECS = 7 * 24 * 3600;
export const MAX_TOTAL_FEE_BPS = 1_000;

export function feedForId(feedIdHex: string): Feed | null {
  const id = feedIdHex.toLowerCase().replace(/^0x/, "");
  for (const asset of ASSETS) {
    if (FEEDS[asset].feedId.slice(2) === id) return FEEDS[asset];
  }
  return null;
}

export function explorerTxUrl(signature: string, cluster: Cluster = SOLANA_CLUSTER): string {
  return `https://explorer.solana.com/tx/${signature}${clusterQuery(cluster)}`;
}
export function explorerAddressUrl(address: PublicKey | string, cluster: Cluster = SOLANA_CLUSTER): string {
  return `https://explorer.solana.com/address/${address.toString()}${clusterQuery(cluster)}`;
}
function clusterQuery(cluster: Cluster): string {
  if (cluster === "mainnet-beta") return "";
  if (cluster === "localnet") return "?cluster=custom&customUrl=http%3A%2F%2Flocalhost%3A8899";
  return "?cluster=devnet";
}
