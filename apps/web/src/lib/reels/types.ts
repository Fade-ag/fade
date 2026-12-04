/** market_reels row (docs/CONTRACT.md "Reels + Portfolio"), as the client sees it. */

/** [unix seconds, YES price in cents] — Kalshi YES-price history, oldest first. */
export type ChartPoint = [number, number];

export interface MarketReel {
  ticker: string;
  event_ticker: string;
  series_ticker: string;
  /** Kalshi's own words for the market (event question + the outcome when it adds context). */
  title: string;
  /** 4–6 words, uppercase. */
  hook: string;
  /** Cost to buy YES / NO on Kalshi right now, in cents (the asks). */
  yes_price: number;
  no_price: number;
  /** Contracts traded (lifetime / last 24h). */
  volume: number;
  volume_24h: number;
  close_time: string | null;
  tags: string[];
  video_url: string | null;
  embed_url: string | null;
  kalshi_url: string;
  active: boolean;
  rank: number | null;
  chart: ChartPoint[] | null;
  updated_at: string;
}

export interface ReelsResponse {
  reels: MarketReel[];
  /** The tag asked for, if any. */
  tag: string | null;
  /** false when a tag matched nothing and `reels` is the regular feed instead. */
  matched: boolean;
}

/** GET /api/reels/market/[ticker]: one Kalshi market, live (any ticker, in the feed or not). */
export interface LiveMarket {
  ticker: string;
  event_ticker: string;
  /** Kalshi's words for it. */
  title: string;
  /** Our hook when the market is in the feed. */
  hook: string | null;
  /** What YES / NO cost on Kalshi right now, cents; the last trade when `priced` is "last". */
  yes_price: number;
  no_price: number;
  /** "last": no two-sided book (game paused, market closing), so the asks would read 100¢/100¢. */
  priced: "ask" | "last";
  volume_24h: number;
  close_time: string | null;
  /** Open with both sides quoted. */
  tradable: boolean;
  kalshi_url: string;
  /** When this quote was read (ISO). */
  at: string;
}
