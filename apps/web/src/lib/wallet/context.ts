"use client";

import type { Signer, TransactionInstruction } from "@solana/web3.js";
import { createContext, useContext } from "react";

export interface SendOptions {
  /** Extra keypairs that must co-sign (e.g. a fresh account). */
  signers?: Signer[];
  /** Fires once the wallet has signed, right before broadcast (drive optimistic UI here). */
  onSigned?: () => void;
}

export interface FadeWallet {
  /** Privy is configured (NEXT_PUBLIC_PRIVY_APP_ID present). */
  enabled: boolean;
  ready: boolean;
  authenticated: boolean;
  address: string | null;
  /** "Privy" for the embedded wallet, otherwise the external wallet name. */
  walletName: string | null;
  login: () => void;
  logout: () => Promise<void>;
  usdcBalance: number | null;
  solBalance: number | null;
  refreshBalances: () => Promise<void>;
  /** Sign with the Privy wallet, send through /api/rpc, confirm by polling. Returns the signature. */
  sendIxs: (ixs: TransactionInstruction[], opts?: SendOptions) => Promise<string>;
  /** Linked X handle (no @), if any. */
  twitterHandle: string | null;
  linkTwitter: () => void;
  /** Privy identity token (for /api/kol/verify). */
  identityToken: string | null;
}

const notReady = async () => {
  throw new Error("Wallet not connected");
};

export const DISCONNECTED: FadeWallet = {
  enabled: false,
  ready: true,
  authenticated: false,
  address: null,
  walletName: null,
  login: () => {},
  logout: async () => {},
  usdcBalance: null,
  solBalance: null,
  refreshBalances: async () => {},
  sendIxs: notReady,
  twitterHandle: null,
  linkTwitter: () => {},
  identityToken: null,
};

export const FadeWalletContext = createContext<FadeWallet>(DISCONNECTED);

/** Wallet state + actions for every app screen. Works (disabled) without Privy configured. */
export function useFadeWallet() {
  return useContext(FadeWalletContext);
}
