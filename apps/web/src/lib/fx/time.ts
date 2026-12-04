"use client";

import { useSyncExternalStore } from "react";

/**
 * Global time scale for slow-mo. 1 normally, 0.25 while anyone holds slow-mo.
 * Reduced motion pins it to 1. `<html data-fx-slowmo>` mirrors the state for CSS.
 */

export const SLOWMO_SCALE = 0.25;

const claims = new Set<symbol | "manual">();
const listeners = new Set<() => void>();
let scale = 1;
let mq: MediaQueryList | null = null;

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  if (!mq) {
    mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    mq.addEventListener?.("change", recompute);
  }
  return mq.matches;
}

function recompute() {
  const next = claims.size > 0 && !prefersReducedMotion() ? SLOWMO_SCALE : 1;
  if (next === scale) return;
  scale = next;
  if (typeof document !== "undefined") document.documentElement.toggleAttribute("data-fx-slowmo", next < 1);
  listeners.forEach((l) => l());
}

/** Manual global switch (fx.slowmo). Charts use holdSlowmo so their claims end with them. */
export function setSlowmo(on: boolean) {
  if (typeof window === "undefined") return;
  if (on) claims.add("manual");
  else claims.delete("manual");
  recompute();
}

/** Hold slow-mo until the returned release is called (ref-counted across holders). */
export function holdSlowmo(): () => void {
  if (typeof window === "undefined") return () => {};
  const id = Symbol("slowmo");
  claims.add(id);
  recompute();
  return () => {
    claims.delete(id);
    recompute();
  };
}

export function getTimeScale() {
  return scale;
}

export function subscribeTimeScale(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

const serverScale = () => 1;

/** 1, or 0.25 during slow-mo. */
export function useTimeScale(): number {
  return useSyncExternalStore(subscribeTimeScale, getTimeScale, serverScale);
}
