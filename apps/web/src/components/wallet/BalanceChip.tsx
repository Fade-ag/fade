"use client";

import { Num } from "@/components/ui/Num";
import { EchoButton } from "@/components/ui/EchoButton";
import { cn } from "@/lib/cn";
import { useFaucet } from "@/lib/hooks/useFaucet";
import { useFadeWallet } from "@/lib/wallet/context";

/** tUSDC balance chip. At zero it becomes GET TEST USDC. */
export function BalanceChip({ className }: { className?: string }) {
  const w = useFadeWallet();
  const faucet = useFaucet();
  if (!w.address || w.usdcBalance == null) return null;

  if (w.usdcBalance <= 0) {
    return (
      <EchoButton tone="gold" size="sm" className={className} onClick={() => void faucet.claim()} disabled={faucet.pending}>
        {faucet.pending ? "MINTING…" : "GET TEST USDC"}
      </EchoButton>
    );
  }

  return (
    <span className={cn("glass inline-flex h-9 items-center gap-2 rounded-full pr-3.5 pl-3", className)}>
      <span className="h-1.5 w-1.5 rounded-full bg-chrome shadow-[0_0_8px_rgb(255_255_255/0.45)]" />
      <Num value={w.usdcBalance} format="usdCents" className="text-[12.5px] text-fg" />
      <span className="type-label hidden text-[9.5px] sm:inline">tUSDC</span>
    </span>
  );
}

/** Standalone faucet button for wide top bars. */
export function FaucetButton({ className }: { className?: string }) {
  const w = useFadeWallet();
  const faucet = useFaucet();
  if (!w.address) return null;
  return (
    <EchoButton tone="ghost" size="sm" className={className} onClick={() => void faucet.claim()} disabled={faucet.pending}>
      {faucet.pending ? "MINTING…" : "GET TEST USDC"}
    </EchoButton>
  );
}
