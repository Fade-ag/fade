"use client";

import { useEffect, useState } from "react";
import type { ReelsResponse } from "./types";

const REFRESH_MS = 60_000;

/**
 * The feed's Kalshi reels: server-rendered list, refreshed every minute from GET /api/reels
 * (rows change when the 5-min sync runs; the active reel gets live odds from useMarket).
 */
export function useReels(initial: ReelsResponse): ReelsResponse {
  const [data, setData] = useState(initial);
  const tag = initial.tag;
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const r = await fetch(`/api/reels${tag ? `?tag=${encodeURIComponent(tag)}` : ""}`);
        if (!r.ok) return;
        const next = (await r.json()) as ReelsResponse;
        if (alive && next.reels.length) setData(next);
      } catch {
        /* keep what we have */
      }
    };
    const id = setInterval(refresh, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [tag]);
  return data;
}
