"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState, type RefObject } from "react";
import { cn } from "@/lib/cn";
import { sound } from "@/lib/auth/feedback";

export type CodeStatus = "idle" | "verifying" | "error" | "success";

const LENGTH = 6;

/**
 * Six-slot code bar. One real input (numeric keypad, one-time-code autofill, paste)
 * sits transparently over six display slots; digits spring in, the caret walks forward,
 * and a full code calls onComplete.
 */
export function CodeCells({
  id,
  value,
  onChange,
  onComplete,
  status,
  inputRef,
  describedBy,
  reduce,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  onComplete: (v: string) => void;
  status: CodeStatus;
  inputRef: RefObject<HTMLInputElement | null>;
  describedBy?: string;
  reduce: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const locked = status === "verifying" || status === "success";
  const active = focused && !locked && value.length < LENGTH ? value.length : -1;

  const tone =
    status === "error"
      ? "border-fade/70 shadow-[0_0_0_1px_rgb(255_46_91/0.35),0_18px_50px_-20px_rgb(255_46_91/0.6)]"
      : status === "success"
        ? "border-gold/80 shadow-[0_0_0_1px_rgb(245_197_66/0.4),0_18px_60px_-18px_rgb(245_197_66/0.75)]"
        : focused
          ? "border-white/20 shadow-[0_0_0_1px_rgb(184_255_44/0.16),0_18px_50px_-24px_rgb(184_255_44/0.45)]"
          : "border-white/10";

  const keepCaretAtEnd = (el: HTMLInputElement) => {
    const n = el.value.length;
    if (el.selectionStart !== n || el.selectionEnd !== n) el.setSelectionRange(n, n);
  };

  return (
    <div className={cn("relative h-16 overflow-hidden rounded-[18px] border bg-ink/60 transition-[border-color,box-shadow] duration-200", tone)}>
      <div aria-hidden className="grid h-full grid-cols-6">
        {Array.from({ length: LENGTH }, (_, i) => {
          const d = value[i];
          const isActive = i === active;
          return (
            <div
              key={i}
              className={cn(
                "relative flex items-center justify-center",
                i > 0 && "border-l border-white/[0.07]",
                isActive && "bg-white/[0.035]",
              )}
            >
              <AnimatePresence initial={false}>
                {d && (
                  <motion.span
                    key={`${i}-${d}`}
                    className={cn(
                      "num absolute text-[28px] leading-none font-semibold",
                      status === "error" ? "text-fade" : status === "success" ? "text-gold" : "text-fg",
                      status === "verifying" && "opacity-70",
                    )}
                    initial={reduce ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.4, filter: "blur(4px)" }}
                    animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
                    exit={reduce ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.7, transition: { duration: 0.12 } }}
                    transition={reduce ? { duration: 0.1 } : { type: "spring", stiffness: 620, damping: 22, mass: 0.7 }}
                  >
                    {d}
                  </motion.span>
                )}
              </AnimatePresence>
              {isActive && <span className="fa-caret h-7 w-[2px] rounded-full bg-ride shadow-[0_0_10px_rgb(184_255_44/0.9)]" />}
              <span
                className={cn(
                  "absolute inset-x-3 bottom-2.5 h-[2px] rounded-full transition-colors duration-200",
                  isActive ? "bg-ride shadow-[0_0_12px_rgb(184_255_44/0.8)]" : d ? "bg-white/18" : "bg-white/8",
                )}
              />
            </div>
          );
        })}
      </div>

      {status === "verifying" && (
        <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
          <span className="fa-scan absolute inset-y-0 left-0 w-full bg-[linear-gradient(90deg,transparent,rgb(184_255_44/0.16)_45%,rgb(184_255_44/0.32)_50%,rgb(184_255_44/0.16)_55%,transparent)]" />
        </span>
      )}

      <label htmlFor={id} className="sr-only">
        6-digit code
      </label>
      <input
        ref={inputRef}
        id={id}
        name="code"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        readOnly={locked}
        value={value}
        aria-invalid={status === "error" || undefined}
        aria-describedby={describedBy}
        onFocus={(e) => {
          setFocused(true);
          keepCaretAtEnd(e.currentTarget);
        }}
        onBlur={() => setFocused(false)}
        onSelect={(e) => keepCaretAtEnd(e.currentTarget)}
        onChange={(e) => {
          const next = e.target.value.replace(/\D/g, "").slice(0, LENGTH);
          if (next === value) return;
          if (next.length > value.length) sound("tick");
          onChange(next);
          if (next.length === LENGTH) onComplete(next);
        }}
        className="fa-code-input absolute inset-0 h-full w-full cursor-text bg-transparent text-[16px] text-transparent caret-transparent outline-none"
        style={{ letterSpacing: "2.4em", textIndent: "1em" }}
      />
    </div>
  );
}
