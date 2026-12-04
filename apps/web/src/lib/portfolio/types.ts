import type { QuoteMarket, QuoteRange } from "@/lib/quotes/types";
import type { MarketReel } from "@/lib/reels/types";
import type { Asset, BattleRow, DirectionName, SideName, StatusName } from "@/lib/types";

/**
 * One holding model for every source, so a new data source (Plaid, EVM…) plugs in without
 * UI changes. Isomorphic: imported by API routes and client components.
 */

export type HoldingSource = "wallet" | "fade" | "brokerage" | "watchlist";
export type Network = "mainnet" | "devnet";
/** "24/7" = crypto; open/closed = the US equity session. */
export type MarketState = QuoteMarket;
export type PriceSource = "jupiter" | "pyth" | "xstock" | "snaptrade";

export interface FadeBet {
  slug: string;
  asset: Asset;
  direction: DirectionName;
  target: number;
  side: SideName | "both";
  rideStake: number;
  fadeStake: number;
  /** Payout (stake included) if that side wins at the current pools, with the battle's own fees. */
  ifRide: number;
  ifFade: number;
  pot: number;
  closeAt: string;
  expiryAt: string;
  status: StatusName;
  outcome: SideName | null;
  /** Settled/void and not claimed yet: what claim_payout would send. */
  claimable: number;
}

export interface Holding {
  /** Stable key: `wallet:<mint>`, `fade:<slug>`, `brokerage:<account>:<symbol>`, `watchlist:<ticker>`. */
  id: string;
  source: HoldingSource;
  /** Display ticker: SOL, BONK, NVDA. */
  symbol: string;
  name: string;
  /** Units (tokens, shares). null = no position (watchlist). */
  amount: number | null;
  /** USD per unit; null = unpriced. */
  price: number | null;
  /** USD value of the position; null = no position. */
  value: number | null;
  /** 24h price change in percent (1.5 = +1.5%). */
  change24hPct: number | null;
  /** Uppercase tags for LIVE ACTION FOR YOUR BAGS (battle assets, stock tickers). */
  tags: string[];
  priceSource: PriceSource | null;
  market: MarketState | null;
  network: Network | null;
  /** Battle asset whose live Pyth tick re-prices this holding between refreshes (SOL, BTC…). */
  liveAsset: Asset | null;
  /** Stock ticker whose live quote re-prices this holding between refreshes. */
  liveTicker: string | null;
  /**
   * The Pyth symbol that moves this holding and its quote when the server priced it. The
   * client re-prices by the ratio quoteNow / px (an LST or xStock keeps its own price level).
   */
  live?: { symbol: string; px: number } | null;
  mint?: string;
  /** Brokerage account display name. */
  account?: string;
  bet?: FadeBet;
}

export interface PortfolioTotals {
  /** USD net worth: mainnet wallet + brokerage (+ FADE once it runs on mainnet). */
  value: number;
  /** USD change over 24h on the current holdings at today's prices. */
  change24h: number;
  change24hPct: number | null;
  parts: { wallet: number; brokerage: number; fade: number };
}

export type BrokerageState = "off" | "unlinked" | "linked" | "error";

export interface PortfolioResponse {
  /** Linked Solana wallets read for WALLET · MAINNET. */
  wallets: string[];
  /** Wallet + FADE + brokerage rows, biggest first per section. */
  holdings: Holding[];
  totals: PortfolioTotals;
  watchlist: { tickers: string[]; isDefault: boolean };
  status: { wallet: "ok" | "error"; fade: "ok" | "error"; brokerage: BrokerageState };
  /** Did this fetch write a net-worth snapshot (>= 5 min since the last)? */
  snapshot: boolean;
  /** Server time (ms). */
  asOf: number;
}

export type Range = QuoteRange;
export const RANGES: { id: Range; label: string; secs: number }[] = [
  { id: "1h", label: "1H", secs: 3600 },
  { id: "24h", label: "24H", secs: 86_400 },
  { id: "7d", label: "7D", secs: 7 * 86_400 },
  { id: "all", label: "ALL", secs: 365 * 86_400 },
];

/** [unix seconds, USD] */
export type ValuePoint = [t: number, v: number];

export type ReelLite = Pick<
  MarketReel,
  "ticker" | "title" | "hook" | "yes_price" | "no_price" | "volume_24h" | "close_time" | "kalshi_url" | "tags"
>;

/** LIVE ACTION FOR YOUR BAGS: a live battle on a bag, a Kalshi reel tagged with one, or a prompt to call it. */
export type BagItem =
  | { kind: "battle"; tag: string; href: string; battle: BattleRow }
  | { kind: "reel"; tag: string; href: string; reel: ReelLite }
  | { kind: "call"; tag: Asset; href: string };

/** Default watchlist (signed out, or nothing saved yet) and the quick-add chips. */
export const DEFAULT_WATCHLIST = ["BTC", "SOL", "NVDA", "TSLA", "COIN"] as const;
export const QUICK_ADD = ["NVDA", "TSLA", "PLTR", "COIN"] as const;
export const WATCHLIST_MAX = 20;
export const TICKER_RE = /^[A-Z][A-Z0-9.]{0,9}$/;
