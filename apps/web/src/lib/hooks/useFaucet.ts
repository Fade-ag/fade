"use client";

import { useCallback, useState } from "react";
import { useFadeWallet } from "@/lib/wallet/context";
import { usd } from "@/lib/format";
import { explorerTx } from "@/lib/wallet/config";
import { toast } from "./useToast";

/** GET TEST USDC: POST /api/faucet, then refresh balances as the airdrop lands. */
export function useFaucet() {
  const wallet = useFadeWallet();
  const [pending, setPending] = useState(false);

  const claim = useCallback(async () => {
    if (!wallet.address) {
      wallet.login();
      return;
    }
    if (pending) return;
    setPending(true);
    try {
      const res = await fetch("/api/faucet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet: wallet.address }),
      });
      if (res.status === 429) {
        toast("FAUCET COOLDOWN", "chrome");
        return;
      }
      const json = (await res.json().catch(() => ({}))) as { signature?: string; usdc?: number };
      if (!res.ok) {
        toast("FAUCET DOWN", "fade");
        return;
      }
      toast(`+${usd(Number(json.usdc) || 0)} tUSDC`, "ride", json.signature ? { href: explorerTx(json.signature) } : {});
      await wallet.refreshBalances();
      setTimeout(() => void wallet.refreshBalances(), 2500);
    } catch {
      toast("FAUCET DOWN", "fade");
    } finally {
      setPending(false);
    }
  }, [wallet, pending]);

  return { claim, pending };
}
