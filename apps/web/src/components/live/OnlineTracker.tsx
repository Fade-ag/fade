"use client";

import { usePresence } from "@/lib/live/usePresence";

/** Counts this tab in the lobby while it's visible, on every app page: the lobby's N ONLINE is everyone on the app. */
export function OnlineTracker() {
  usePresence(null, { track: true });
  return null;
}
