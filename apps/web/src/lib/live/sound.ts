"use client";

import { sfx, type SfxName } from "@/lib/sfx";

/**
 * Live-kit sound: same behavior as the screens' `play()` in @/lib/hooks/sound.
 * Never throws, silent while muted, silent before the first user gesture (sfx gates this too;
 * checked here so background events never touch audio first), and a name missing from sfx is a no-op.
 */
export function play(name: SfxName) {
  try {
    if (typeof window === "undefined" || !sfx.isEnabled()) return;
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
    const fn = (sfx as unknown as Record<string, unknown>)[name];
    if (typeof fn === "function") (fn as () => void).call(sfx);
  } catch {
    // sound is decoration: never break the UI
  }
}

let lastPopId = 0;
let lastPopAt = 0;

/** Chat pop, once per message id across every mounted chat, at most ~3 per second. */
export function popFor(messageId: number) {
  if (messageId <= lastPopId) return;
  lastPopId = messageId;
  const now = performance.now();
  if (now - lastPopAt < 320) return;
  lastPopAt = now;
  play("pop");
}
