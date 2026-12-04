/** Video news shapes (docs/CONTRACT.md "Video news"). Pure: server, client and scripts. */

import type { MarketReel } from "@/lib/reels/types";

export type VideoKind = "short" | "clip";
export type PairKind = "kalshi" | "ticker";

/** The paired Kalshi market as stored in market_reels (first paint; the dock ticks it live). */
export type VideoMarket = Pick<
  MarketReel,
  "ticker" | "title" | "hook" | "yes_price" | "no_price" | "volume_24h" | "close_time" | "kalshi_url" | "tags"
>;

/** video_reels row. */
export interface VideoReelRow {
  video_id: string;
  channel_id: string;
  /** The channel's own name (attribution). */
  channel_title: string;
  title: string;
  published_at: string;
  kind: VideoKind;
  /** YouTube's own thumbnail of this video; only ever its poster. */
  thumb_url: string;
  tags: string[];
  pair_kind: PairKind;
  /** Kalshi market ticker (kalshi) or Pyth symbol (ticker). */
  pair_ref: string;
  /** Pairing weight (Kalshi 24h volume, a live battle on the ticker). Never views. */
  score: number;
  active: boolean;
  checked_at: string;
  /** GET /api/videos only, kalshi pairs. */
  market?: VideoMarket | null;
  /** GET /api/videos only, ticker pairs on a battle asset: the newest open battle on it. */
  battle_slug?: string | null;
}

/** One way to embed the LIVE NEWS stream. */
export interface LiveSource {
  channelId: string;
  channelTitle: string;
  /** The stream's video id; null = the channel's current live stream (embed/live_stream?channel=). */
  videoId: string | null;
  /** The stream's own title from oEmbed, when known. */
  title?: string | null;
}

/** The LIVE NEWS reel: the stream (first source that plays) and what its ticking bar shows. */
export interface LiveStream {
  /** Embed host that passed the test (docs/qa/youtube-embeds.md). */
  host: string;
  /** In order; the player moves to the next one on an embed error. */
  sources: LiveSource[];
  /** Kalshi markets for the bar (most traded, finance first), as stored; ticked live on the client. */
  markets: VideoMarket[];
  /** Pyth symbols for the bar, all with a real price when this was built. */
  symbols: string[];
  /** Newest open battle per battle asset (BTC -> slug), for taps on the bar's prices. */
  battles: Record<string, string>;
  /** When the pinned stream ids were last confirmed embeddable (ISO). */
  checkedAt: string | null;
}

/** GET /api/videos */
export interface VideosResponse {
  videos: VideoReelRow[];
  live: LiveStream;
}
