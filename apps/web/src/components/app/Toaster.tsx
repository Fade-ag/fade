"use client";

import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/cn";
import { dismissToast, useToasts, type ToastTone } from "@/lib/hooks/useToast";

const DOT: Record<ToastTone, string> = {
  ride: "bg-ride shadow-[0_0_10px_rgb(184_255_44/0.8)]",
  fade: "bg-fade shadow-[0_0_10px_rgb(255_46_91/0.8)]",
  gold: "bg-gold shadow-[0_0_10px_rgb(245_197_66/0.8)]",
  chrome: "bg-chrome",
};

/** Top-center toasts under the bar. Short labels only. */
export function Toaster() {
  const toasts = useToasts();
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-[calc(var(--top-h)+10px)] z-[70] flex flex-col items-center gap-2 px-4"
    >
      <AnimatePresence initial={false}>
        {toasts.map((t) => {
          const body = (
            <>
              <span className={cn("h-1.5 w-1.5 rounded-full", DOT[t.tone])} />
              <span className="type-label text-fg">{t.text}</span>
            </>
          );
          return (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: -14, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.98 }}
              transition={{ type: "spring", stiffness: 520, damping: 34 }}
              className="pointer-events-auto"
            >
              {t.href ? (
                <a
                  href={t.href}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => dismissToast(t.id)}
                  className="glass flex h-9 items-center gap-2.5 rounded-full px-4"
                >
                  {body}
                </a>
              ) : (
                <button type="button" onClick={() => dismissToast(t.id)} className="glass flex h-9 items-center gap-2.5 rounded-full px-4">
                  {body}
                </button>
              )}
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
