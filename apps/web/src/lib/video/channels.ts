/**
 * Official channels only (docs/qa/youtube-embeds.md has the ids, how they were confirmed and
 * the embed test). Pure: server, client and scripts.
 */

import type { LiveSource, VideoKind } from "./types";

/** The host every embed test passed on (privacy-enhanced mode). */
export const YT_HOST = "https://www.youtube-nocookie.com";

export interface VideoChannel {
  id: string;
  title: string;
  /** Passed to tagsFor: CoinDesk is crypto, so DOGE/HYPE/XRP count there. */
  category?: string;
}

/** Shorts sources, newest first per channel via the channel's Shorts playlist feed (UUSH…). */
export const SHORTS_CHANNELS: readonly VideoChannel[] = [
  { id: "UCIALMKvObZNtJ6AmdCLP7Lg", title: "Bloomberg Television" },
  { id: "UCrp_UI8XtuYfpiqluWLD7Lw", title: "CNBC Television" },
  { id: "UCvJJ_dzjViJCoLf5uKUTwoA", title: "CNBC" },
  { id: "UCEAZeUIeJs0IjQiqTCdVSIg", title: "Yahoo Finance" },
  { id: "UCb--64Gl51jIEVE-GLDAVTg", title: "C-SPAN" },
  { id: "UC7TghOL755nBk7HelHoi9LQ", title: "CoinDesk", category: "Crypto" },
  { id: "UCqoSrYgusd8ZddtMoWhjHYA", title: "Schwab Network" },
];

const ALLOWED = new Set(SHORTS_CHANNELS.map((c) => c.id));
export function isAllowedChannel(id: string): boolean {
  return ALLOWED.has(id);
}

/**
 * LIVE NEWS, in order: Bloomberg Television's 24/7 stream (id, then the channel's live form),
 * then Yahoo Finance's. All four played muted inline at 390x844 on youtube-nocookie.com.
 * A 24/7 stream gets a new id when the channel restarts it: update the pin here.
 */
export const LIVE_SOURCES: readonly LiveSource[] = [
  { channelId: "UCIALMKvObZNtJ6AmdCLP7Lg", channelTitle: "Bloomberg Television", videoId: "QB5BNdBFujE" },
  { channelId: "UCIALMKvObZNtJ6AmdCLP7Lg", channelTitle: "Bloomberg Television", videoId: null },
  { channelId: "UCEAZeUIeJs0IjQiqTCdVSIg", channelTitle: "Yahoo Finance", videoId: "KQp-e_XQnDE" },
  { channelId: "UCEAZeUIeJs0IjQiqTCdVSIg", channelTitle: "Yahoo Finance", videoId: null },
];

export function shortsFeedUrl(channelId: string): string {
  return `https://www.youtube.com/feeds/videos.xml?playlist_id=UUSH${channelId.slice(2)}`;
}

/** WATCH ON YOUTUBE: the video's canonical page (opens the YouTube app on phones). */
export function watchUrl(videoId: string, kind: VideoKind = "clip"): string {
  return kind === "short" ? `https://www.youtube.com/shorts/${videoId}` : `https://www.youtube.com/watch?v=${videoId}`;
}

export function liveWatchUrl(src: LiveSource): string {
  return src.videoId ? watchUrl(src.videoId) : `https://www.youtube.com/channel/${src.channelId}/live`;
}

export function channelUrl(channelId: string): string {
  return `https://www.youtube.com/channel/${channelId}`;
}

/**
 * Posters, best first: YouTube's own thumbnails of the same video, never edited. Shorts have a
 * 9:16 one (oar2, 1080x1920); 16:9 videos a maxres one (1280x720); hqdefault (480x360) always exists.
 */
export function posterUrls(videoId: string, kind: VideoKind, live = false): string[] {
  const base = `https://i.ytimg.com/vi/${videoId}`;
  if (kind === "short") return [`${base}/oar2.jpg`, `${base}/hqdefault.jpg`];
  return live
    ? [`${base}/maxresdefault_live.jpg`, `${base}/hqdefault_live.jpg`]
    : [`${base}/maxresdefault.jpg`, `${base}/hqdefault.jpg`];
}

export const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
