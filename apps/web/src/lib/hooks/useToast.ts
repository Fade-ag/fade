"use client";

import { useSyncExternalStore } from "react";

/** Tiny global toast store (no provider). <Toaster/> in the app shell renders it. */

export type ToastTone = "ride" | "fade" | "gold" | "chrome";
export interface Toast {
  id: number;
  text: string;
  tone: ToastTone;
  href?: string;
}

let toasts: Toast[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function toast(text: string, tone: ToastTone = "chrome", opts: { href?: string; ms?: number } = {}) {
  const id = ++seq;
  toasts = [...toasts.slice(-2), { id, text, tone, href: opts.href }];
  emit();
  setTimeout(() => dismissToast(id), opts.ms ?? 3600);
  return id;
}

export function dismissToast(id: number) {
  const next = toasts.filter((t) => t.id !== id);
  if (next.length !== toasts.length) {
    toasts = next;
    emit();
  }
}

const NONE: Toast[] = [];
export function useToasts(): Toast[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => toasts,
    () => NONE,
  );
}
