"use client";

/** A battle this tab just deployed: its page plays the entrance burst once. */
const KEY = "fade:fresh";

export function markFresh(slug: string) {
  try {
    window.sessionStorage.setItem(KEY, slug);
  } catch {
    // private mode: no entrance burst
  }
}

/** True once for the slug that was just deployed. */
export function takeFresh(slug: string): boolean {
  try {
    if (window.sessionStorage.getItem(KEY) !== slug) return false;
    window.sessionStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}

/** Peek without consuming (the not-found retry uses it while the row syncs). */
export function isFresh(slug: string): boolean {
  try {
    return window.sessionStorage.getItem(KEY) === slug;
  } catch {
    return false;
  }
}
