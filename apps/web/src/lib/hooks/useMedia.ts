"use client";

import { useSyncExternalStore } from "react";

/** Media query match (false on the server and first paint). Mount-one-of-two layouts use it. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export const WIDE = "(min-width: 1024px)";
