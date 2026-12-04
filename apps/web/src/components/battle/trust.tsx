"use client";

import { motion } from "motion/react";
import { cn } from "@/lib/cn";
import { solscanAccount } from "@/lib/explorer";
import type { Asset } from "@/lib/types";

/**
 * Trust marks (CONTRACT "Feel"): quiet, mono, precise. Credibility, not decoration.
 */

/** Pyth feed page per asset (verified: app.pyth.com/explore/Crypto.<ASSET>%2FUSD resolves for all five). */
export function pythFeedUrl(asset: Asset) {
  return `https://app.pyth.com/explore/Crypto.${asset}%2FUSD`;
}

/** SETTLED BY PYTH micro-badge, set beside every live price readout. */
export function PythBadge({ asset, live = true, className }: { asset: Asset; live?: boolean; className?: string }) {
  return (
    <a
      href={pythFeedUrl(asset)}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      aria-label={`${asset}/USD price feed on Pyth`}
      className={cn(
        "inline-flex h-[18px] shrink-0 items-center gap-1.5 rounded-[5px] px-1.5 font-mono text-[9px] leading-none tracking-[0.14em] text-mute ring-1 ring-line-2 transition-colors hover:text-fg hover:ring-white/25",
        className,
      )}
    >
      {live ? (
        <motion.span
          aria-hidden
          className="size-1 rounded-full bg-ride"
          animate={{ opacity: [1, 0.25, 1] }}
          transition={{ duration: 1.2, repeat: Infinity }}
        />
      ) : (
        <span aria-hidden className="size-1 rounded-full bg-mute" />
      )}
      SETTLED BY PYTH
    </a>
  );
}

/** Solscan ↗ to the battle's on-chain account (program, pools, escrow). */
export function SolscanLink({ address, className }: { address: string; className?: string }) {
  if (!address) return null;
  return (
    <a
      href={solscanAccount(address)}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      aria-label="Battle account on Solscan"
      className={cn("font-mono text-[10px] tracking-[0.14em] text-dim transition-colors hover:text-fg", className)}
    >
      Solscan ↗
    </a>
  );
}
