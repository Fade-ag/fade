"use client";

import { fx } from "@/lib/fx";
import { sfx } from "@/lib/sfx";

/**
 * Guarded sound + spark calls for the sign-in sheet: if the sfx / fx kits rename or drop
 * something, the sheet keeps working silently.
 */

export type AuthSound = "click" | "whoosh" | "swipe" | "pop" | "tick" | "rankup" | "rekt";

export function sound(name: AuthSound, ...args: unknown[]) {
  const fn = (sfx as unknown as Record<string, unknown>)[name];
  if (typeof fn === "function") (fn as (...a: unknown[]) => void).apply(sfx, args);
}

type SparkKit = {
  sparksAt?: (el: Element, o: { tone?: "gold"; power?: 1 | 2 | 3 }) => void;
  sparks?: (o: { x: number; y: number; tone?: "gold"; power?: 1 | 2 | 3 }) => void;
};

/** Gold spark burst from the center of an element. */
export function goldBurst(el: Element | null | undefined, power: 1 | 2 | 3 = 2) {
  if (!el) return;
  const kit = fx as unknown as SparkKit;
  if (typeof kit.sparksAt === "function") {
    kit.sparksAt(el, { tone: "gold", power });
  } else if (typeof kit.sparks === "function") {
    const r = el.getBoundingClientRect();
    kit.sparks({ x: r.left + r.width / 2, y: r.top + r.height / 2, tone: "gold", power });
  }
}
