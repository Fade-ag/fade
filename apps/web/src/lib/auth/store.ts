"use client";

import { useSyncExternalStore } from "react";

/**
 * Open state of the FADE sign-in sheet. Anything can call openLogin(); <LoginSheet />
 * (mounted inside PrivyProvider) renders it. Safe to import from server-rendered code.
 */

let open = false;
const listeners = new Set<() => void>();

function set(next: boolean) {
  if (open === next) return;
  open = next;
  listeners.forEach((l) => l());
}

export function openLogin() {
  set(true);
}

export function closeLogin() {
  set(false);
}

export function isLoginOpen() {
  return open;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useLoginOpen() {
  return useSyncExternalStore(subscribe, isLoginOpen, () => false);
}
