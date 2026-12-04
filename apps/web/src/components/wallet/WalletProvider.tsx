"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { TransactionInstruction } from "@solana/web3.js";
import { fetchBalances, sendInstructions } from "@/lib/wallet/chain";
import { PRIVY_APP_ID, PRIVY_CLIENT_ID } from "@/lib/wallet/config";
import { DISCONNECTED, FadeWalletContext, type FadeWallet, type SendOptions } from "@/lib/wallet/context";
import type { BridgeState } from "./PrivyBridge";

// Privy is heavy and browser-only: load it after hydration, beside the app (never around it).
const PrivyBridge = dynamic(() => import("./PrivyBridge"), { ssr: false });

const BALANCE_POLL_MS = 30_000;

export function WalletProvider({ children }: { children: ReactNode }) {
  const enabled = PRIVY_APP_ID.length > 0;
  const [bridge, setBridge] = useState<BridgeState | null>(null);
  const [balances, setBalances] = useState<{ usdc: number | null; sol: number | null }>({ usdc: null, sol: null });
  const wantsLogin = useRef(false);
  const address = bridge?.address ?? null;

  const refreshBalances = useCallback(async () => {
    if (!address) return;
    const next = await fetchBalances(address);
    setBalances((prev) => ({ usdc: next.usdc ?? prev.usdc, sol: next.sol ?? prev.sol }));
  }, [address]);

  // Balances: on connect, every 30s while visible, and on tab focus.
  useEffect(() => {
    if (!address) {
      setBalances({ usdc: null, sol: null });
      return;
    }
    void refreshBalances();
    const tick = () => {
      if (document.visibilityState === "visible") void refreshBalances();
    };
    const id = window.setInterval(tick, BALANCE_POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [address, refreshBalances]);

  // A CONNECT tap before Privy finished loading: open the modal once it is ready.
  useEffect(() => {
    if (bridge?.ready && wantsLogin.current) {
      wantsLogin.current = false;
      if (!bridge.authenticated) bridge.actions.login();
    }
  }, [bridge]);

  const login = useCallback(() => {
    if (!enabled) return;
    if (bridge?.ready) bridge.actions.login();
    else wantsLogin.current = true;
  }, [enabled, bridge]);

  const sendIxs = useCallback(
    async (ixs: TransactionInstruction[], opts?: SendOptions) => {
      if (!bridge?.address) throw new Error("Wallet not connected");
      const signature = await sendInstructions({
        ixs,
        payer: bridge.address,
        signTx: bridge.actions.signTx,
        signers: opts?.signers,
        onSigned: opts?.onSigned,
      });
      void refreshBalances();
      return signature;
    },
    [bridge, refreshBalances],
  );

  const value = useMemo<FadeWallet>(() => {
    if (!enabled) return DISCONNECTED;
    return {
      enabled: true,
      ready: bridge?.ready ?? false,
      authenticated: bridge?.authenticated ?? false,
      address,
      walletName: bridge?.walletName ?? null,
      login,
      logout: async () => {
        await bridge?.actions.logout();
      },
      usdcBalance: balances.usdc,
      solBalance: balances.sol,
      refreshBalances,
      sendIxs,
      twitterHandle: bridge?.twitterHandle ?? null,
      linkTwitter: () => bridge?.actions.linkTwitter(),
      identityToken: bridge?.identityToken ?? null,
    };
  }, [enabled, bridge, address, login, balances, refreshBalances, sendIxs]);

  return (
    <FadeWalletContext.Provider value={value}>
      {children}
      {enabled && <PrivyBridge appId={PRIVY_APP_ID} clientId={PRIVY_CLIENT_ID} onChange={setBridge} />}
    </FadeWalletContext.Provider>
  );
}
