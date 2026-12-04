/**
 * 1-tap Solana wallets on the sign-in sheet (Phantom, Solflare).
 *
 * Injected (desktop extension, or the wallet's own in-app browser): the sheet connects the
 * wallet and signs in with SIWS, no picker. Not injected:
 * - phones: open this page inside the wallet's in-app browser with Privy's own return params,
 *   so Privy resumes the wallet login there (same link Privy's picker builds);
 * - desktop: open the wallet's download page.
 */

export type WalletPick = "phantom" | "solflare";

export const WALLET_PICKS: readonly WalletPick[] = ["phantom", "solflare"];

/** Wallet Standard names, as the extensions register them. */
export const WALLET_NAME: Record<WalletPick, string> = { phantom: "Phantom", solflare: "Solflare" };

export const WALLET_LABEL: Record<WalletPick, string> = { phantom: "PHANTOM", solflare: "SOLFLARE" };

const INSTALL: Record<WalletPick, string> = {
  phantom: "https://phantom.com/download",
  solflare: "https://solflare.com/download",
};

const BROWSE: Record<WalletPick, string> = {
  phantom: "https://phantom.app/ul/browse/",
  solflare: "https://solflare.com/ul/v1/browse/",
};

type Injected = { phantom?: { solana?: { isPhantom?: boolean } }; solflare?: { isSolflare?: boolean } };

/** The same checks Privy uses to call a wallet installed. */
export function isInjected(pick: WalletPick): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as Injected;
  return pick === "phantom" ? !!w.phantom?.solana?.isPhantom : !!w.solflare?.isSolflare;
}

/** Phones and tablets (iPadOS reports a Mac user agent, so check touch too). */
export function isMobileDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod|Android/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/**
 * Universal link that opens this page in the wallet's in-app browser. The privy_* params are
 * Privy's mobile-return protocol (@privy-io/react-auth 3.52): on load inside the wallet, Privy
 * reconnects that wallet and runs its login. If Privy ever drops them, the page still opens in
 * the wallet with the wallet injected, and one tap on the sheet finishes.
 */
export function walletBrowseLink(pick: WalletPick): string {
  const url = new URL(window.location.href);
  url.searchParams.set("privy_connector", "solana_adapter");
  url.searchParams.set("privy_wallet_client", pick);
  url.searchParams.set("privy_connect_only", "false");
  const target = encodeURIComponent(url.href.replace(/\/$/, ""));
  return `${BROWSE[pick]}${target}?ref=${target}`;
}

export function walletInstallLink(pick: WalletPick): string {
  return INSTALL[pick];
}

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
