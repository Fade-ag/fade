import type { BattleRow } from "@/lib/types";
import type { LiveStream, VideoReelRow } from "@/lib/video/types";
import type { MarketReel } from "./types";

export type { LiveStream, VideoReelRow };

/** One screen of the LIVE feed. Every kind's component takes `{ active, near, wide }`. */
export type FeedItem =
  | { kind: "battle"; key: string; battle: BattleRow }
  | { kind: "kalshi"; key: string; reel: MarketReel }
  | { kind: "video"; key: string; video: VideoReelRow }
  | { kind: "live"; key: "live-news"; stream: LiveStream };

/**
 * LIVE feed order: battles first (pinned), then Kalshi reels in rank order, the reels
 * repeated `cycles` times so the feed never runs out. Keys stay unique per lap.
 */
export function composeFeed(battles: BattleRow[], reels: MarketReel[], cycles = 1): FeedItem[] {
  const items: FeedItem[] = battles.map((battle) => ({ kind: "battle", key: `b:${battle.slug}`, battle }));
  const laps = reels.length ? Math.max(1, cycles) : 0;
  for (let lap = 0; lap < laps; lap++) {
    for (const reel of reels) items.push({ kind: "kalshi", key: `k:${reel.ticker}:${lap}`, reel });
  }
  return items;
}

/** Battles on the tag's asset (`/app?tag=BTC`). */
export function battlesForTag(battles: BattleRow[], tag: string | null): BattleRow[] {
  return tag ? battles.filter((b) => b.asset === tag) : battles;
}
