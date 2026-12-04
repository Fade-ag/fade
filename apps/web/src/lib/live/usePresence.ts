"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { joinRoom, viewersTopic } from "./realtime";

function subscribeVisibility(cb: () => void) {
  document.addEventListener("visibilitychange", cb);
  return () => document.removeEventListener("visibilitychange", cb);
}

/** Tab is visible (true on the server so SSR markup is stable). */
export function useVisible(): boolean {
  return useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState !== "hidden",
    () => true,
  );
}

/**
 * Live viewer count for a battle (null = lobby) via Supabase Realtime presence.
 * `track` = count this tab (pass the reel's `active`); hidden tabs are never counted.
 * Returns null until the first presence sync (or without Supabase): show nothing, never a guess.
 */
export function usePresence(slug: string | null, opts: { track?: boolean } = {}): number | null {
  const track = opts.track ?? true;
  const visible = useVisible();
  const topic = viewersTopic(slug);
  const [state, setState] = useState<{ topic: string; count: number | null }>({ topic, count: null });

  useEffect(() => joinRoom(topic, track && visible, (count) => setState({ topic, count })), [topic, track, visible]);

  return state.topic === topic ? state.count : null;
}
