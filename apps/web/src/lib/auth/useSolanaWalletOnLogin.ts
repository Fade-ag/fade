"use client";

import { usePrivy } from "@privy-io/react-auth";
import { useCreateWallet, useWallets } from "@privy-io/react-auth/solana";
import { useEffect, useRef } from "react";

const RETRY_MS = 2500;

/**
 * Privy only applies `embeddedWallets.solana.createOnLogin` inside its own modal. The FADE
 * sheet logs in headless (email, X, Google), so do the same here: a signed-in user with no
 * Solana wallet gets an embedded one ("users-without-wallets"). One retry per sign-in.
 * Call once, inside <PrivyProvider>.
 */
export function useSolanaWalletOnLogin() {
  const { ready, authenticated, user } = usePrivy();
  const { ready: walletsReady } = useWallets();
  const { createWallet } = useCreateWallet();

  // createWallet is a new function every render: call the latest one from a ref.
  const create = useRef(createWallet);
  useEffect(() => {
    create.current = createWallet;
  });

  const tried = useRef<string | null>(null);
  const retry = useRef(0);

  const needsWallet =
    ready &&
    authenticated &&
    walletsReady &&
    !!user &&
    !user.linkedAccounts.some((a) => a.type === "wallet" && "chainType" in a && a.chainType === "solana");
  const userId = user?.id ?? null;

  useEffect(() => {
    if (ready && !authenticated) tried.current = null;
  }, [ready, authenticated]);

  useEffect(() => {
    if (!needsWallet || !userId || tried.current === userId) return;
    tried.current = userId;
    create.current().catch(() => {
      retry.current = window.setTimeout(() => {
        create.current().catch((e: unknown) => console.warn("[auth] Solana wallet not created", e));
      }, RETRY_MS);
    });
  }, [needsWallet, userId]);

  useEffect(() => () => window.clearTimeout(retry.current), []);
}
