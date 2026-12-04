"use client";

import { motion } from "motion/react";
import { useId } from "react";
import { cn } from "@/lib/cn";
import { sfx } from "@/lib/sfx";

/** Segmented pill with a springing thumb. Labels are 1-2 words. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className,
  size = "md",
  ariaLabel,
}: {
  options: { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
  size?: "sm" | "md";
  ariaLabel?: string;
}) {
  const layoutId = useId();
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn("glass relative inline-flex items-center rounded-full p-1", className)}
    >
      {options.map((o) => {
        const active = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => {
              if (!active) {
                sfx.click();
                onChange(o.id);
              }
            }}
            className={cn(
              "relative z-10 shrink-0 whitespace-nowrap rounded-full font-sans font-semibold uppercase tracking-[0.12em] transition-colors",
              size === "sm" ? "h-7 px-3 text-[10px]" : "h-8 px-3.5 text-[10.5px]",
              active ? "text-ink" : "text-mute hover:text-fg",
            )}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                className="absolute inset-0 -z-10 rounded-full bg-[linear-gradient(180deg,#ffffff_0%,#e3e6eb_55%,#c6cbd3_100%)] shadow-[inset_0_1px_0_#fff,0_6px_18px_-8px_rgb(255_255_255/0.5)]"
                transition={{ type: "spring", stiffness: 520, damping: 38 }}
              />
            )}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
