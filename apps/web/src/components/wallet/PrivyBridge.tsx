"use client";

import "@/lib/wallet/polyfill";
import { PrivyProvider, useIdentityToken, usePrivy, type User } from "@privy-io/react-auth";
import {
  defaultSolanaRpcsPlugin,
  toSolanaWalletConnectors,
  useSignTransaction,
  useWallets,
  type ConnectedStandardSolanaWallet,
} from "@privy-io/react-auth/solana";
import { useEffect, useMemo, useRef } from "react";
import { LoginSheet } from "@/components/auth/LoginSheet";
import { PRIVY_APPEARANCE } from "@/lib/auth/appearance";
import { openLogin } from "@/lib/auth/store";
import { useIdentityTokenSync } from "@/lib/auth/useIdentityTokenSync";
import { IS_LOCALNET, SOLANA_CHAIN } from "@/lib/wallet/config";

/**
 * Privy lives here, loaded lazily (ssr: false) beside the app instead of wrapping it.
 * App screens never call Privy hooks: <Bridge> reports state + actions up to WalletProvider.
 */

export interface BridgeActions {
  login: () => void;
  logout: () => Promise<void>;
  linkTwitter: () => void;
  signTx: (serialized: Uint8Array) => Promise<Uint8Array>;
}

export interface BridgeState {
  ready: boolean;
  authenticated: boolean;
  address: string | null;
  walletName: string | null;
  twitterHandle: string | null;
  identityToken: string | null;
  actions: BridgeActions;
}

const solanaConnectors = toSolanaWalletConnectors();
const solanaRpcs = defaultSolanaRpcsPlugin();

export default function PrivyBridge({
  appId,
  clientId,
  onChange,
}: {
  appId: string;
  clientId?: string;
  onChange: (state: BridgeState) => void;
}) {
  return (
    <PrivyProvider
      appId={appId}
      clientId={clientId || undefined}
      config={{
        // Obsidian theme, lime accent, FADE logo, Solana wallets only (lib/auth/appearance.ts).
        appearance: PRIVY_APPEARANCE,
        loginMethods: ["email", "google", "twitter", "wallet"],
        embeddedWallets: {
          ethereum: { createOnLogin: "off" },
          solana: { createOnLogin: "users-without-wallets" },
        },
        externalWallets: {
          solana: { connectors: solanaConnectors, chain: SOLANA_CHAIN },
        },
        // Privy-hosted devnet RPC for its own confirm/simulate screens. Our sends use /api/rpc.
        plugins: [solanaRpcs],
      }}
    >
      <Bridge onChange={onChange} />
      {/* FADE sign-in sheet (headless Privy hooks, so it lives inside the provider). */}
      <LoginSheet />
    </PrivyProvider>
  );
}

function isPrivyWallet(w: ConnectedStandardSolanaWallet) {
  return (w.standardWallet as { isPrivyWallet?: boolean }).isPrivyWallet === true || w.standardWallet.name === "Privy";
}

/** Prefer the user's primary Solana wallet, then any linked one, then the embedded wallet. */
function pickWallet(wallets: ConnectedStandardSolanaWallet[], user: User | null) {
  if (!wallets.length || !user) return null;
  const linked = new Set(
    user.linkedAccounts
      .filter((a) => a.type === "wallet" && "chainType" in a && a.chainType === "solana")
      .map((a) => (a as { address: string }).address),
  );
  const primary = user.wallet?.chainType === "solana" ? user.wallet.address : null;
  return (
    wallets.find((w) => w.address === primary) ??
    wallets.find((w) => linked.has(w.address) && isPrivyWallet(w)) ??
    wallets.find((w) => linked.has(w.address)) ??
    wallets.find(isPrivyWallet) ??
    null
  );
}

function Bridge({ onChange }: { onChange: (state: BridgeState) => void }) {
  const privy = usePrivy();
  const { ready: walletsReady, wallets } = useWallets();
  const { signTransaction } = useSignTransaction();
  const { identityToken } = useIdentityToken();
  // Feeds getFreshIdentityToken() (@/lib/auth/token): refreshes an expiring token before authed calls.
  useIdentityTokenSync();

  const wallet = useMemo(() => pickWallet(wallets, privy.user), [wallets, privy.user]);

  // Latest values for stable action wrappers.
  const latest = useRef({ privy, wallet, signTransaction });
  useEffect(() => {
    latest.current = { privy, wallet, signTransaction };
  });

  const actions = useMemo<BridgeActions>(
    () => ({
      login: () => openLogin(),
      logout: () => latest.current.privy.logout(),
      linkTwitter: () => latest.current.privy.linkTwitter(),
      signTx: async (serialized) => {
        const { wallet: w, signTransaction: sign } = latest.current;
        if (!w) throw new Error("No Solana wallet");
        const { signedTransaction } = await sign({
          transaction: serialized,
          wallet: w,
          chain: SOLANA_CHAIN,
          // Local validator (dev only): Privy's confirm screen simulates on public devnet, where these accounts don't exist.
          ...(IS_LOCALNET ? { options: { uiOptions: { showWalletUIs: false } } } : {}),
        });
        return signedTransaction;
      },
    }),
    [],
  );

  const ready = privy.ready && (!privy.authenticated || walletsReady);
  const address = privy.authenticated ? (wallet?.address ?? null) : null;
  const walletName = wallet ? (isPrivyWallet(wallet) ? "Privy" : wallet.standardWallet.name) : null;
  const twitterHandle = privy.user?.twitter?.username ?? null;

  useEffect(() => {
    onChange({
      ready,
      authenticated: privy.authenticated,
      address,
      walletName,
      twitterHandle,
      identityToken,
      actions,
    });
  }, [onChange, ready, privy.authenticated, address, walletName, twitterHandle, identityToken, actions]);

  return null;
}
