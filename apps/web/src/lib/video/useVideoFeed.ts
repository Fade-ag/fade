"use client";

import { useEffect, useState } from "react";
import type { LiveStream, VideoReelRow, VideosResponse } from "./types";

/**
 * GET /api/videos for the LIVE feed: clips + the LIVE NEWS stream. Fetched once on mount and
 * every 5 min while the tab is visible (the server refreshes clips every 15 min). null until
 * the first answer; a failed read keeps the last good one.
 */

const REFRESH_MS = 5 * 60_000;

export function useVideoFeed(initial: VideosResponse | null = null): VideosResponse | null {
  const [feed, setFeed] = useState<VideosResponse | null>(initial);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const r = await fetch("/api/videos");
        if (!r.ok) return;
        const next = (await r.json()) as VideosResponse;
        if (alive && Array.isArray(next?.videos) && next.live) setFeed(next);
      } catch {
        // offline: keep what we have
      }
    };
    void load();
    const id = window.setInterval(() => void load(), REFRESH_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);
  return feed;
}

type VideoItem = { kind: "video"; key: string; video: VideoReelRow };
type LiveItem = { kind: "live"; key: "live-news"; stream: LiveStream };

/**
 * Weaves the LIVE NEWS reel and the clips into a feed (FeedItem from lib/reels/feed):
 * LIVE NEWS right after the pinned battles, then one clip after every `every` Kalshi reels.
 * Clips not placed by then go at the end. Keys stay unique across Kalshi laps.
 */
export function weaveVideos<T extends { kind: string; key: string }>(
  items: readonly T[],
  feed: VideosResponse | null,
  { every = 2 }: { every?: number } = {},
): (T | VideoItem | LiveItem)[] {
  if (!feed) return [...items];
  const out: (T | VideoItem | LiveItem)[] = [];
  const clips = feed.videos;
  let c = 0;
  let sinceClip = 0;
  let livePlaced = feed.live.sources.length === 0;
  for (const it of items) {
    if (!livePlaced && it.kind !== "battle") {
      out.push({ kind: "live", key: "live-news", stream: feed.live });
      livePlaced = true;
    }
    out.push(it);
    if (it.kind === "kalshi" && ++sinceClip >= every && c < clips.length) {
      const v = clips[c++]!;
      out.push({ kind: "video", key: `v:${v.video_id}`, video: v });
      sinceClip = 0;
    }
  }
  if (!livePlaced) out.push({ kind: "live", key: "live-news", stream: feed.live });
  for (; c < clips.length; c++) out.push({ kind: "video", key: `v:${clips[c]!.video_id}`, video: clips[c]! });
  return out;
}
