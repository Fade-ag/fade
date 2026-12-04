"use client";

import { sfx } from "@/lib/sfx";

/**
 * Guarded sfx call: the fx agent's extended set (swipe, tick, heartbeat, pop, whoosh,
 * rankup, bigbet, countdown) lands in @/lib/sfx; a name that is not there yet is a no-op.
 */
export type SfxName =
  | "click"
  | "chip"
  | "win"
  | "rekt"
  | "swipe"
  | "tick"
  | "heartbeat"
  | "pop"
  | "whoosh"
  | "rankup"
  | "bigbet"
  | "countdown";

export function play(name: SfxName) {
  const fn = (sfx as unknown as Record<string, unknown>)[name];
  if (typeof fn === "function") (fn as () => void).call(sfx);
}
