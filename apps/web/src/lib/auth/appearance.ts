import type { PrivyClientConfig } from "@privy-io/react-auth";
import wordmark from "@/components/brand/wordmark.json";

/**
 * Privy's own screens that still show (wallet picker, LINK X, embedded-wallet confirms):
 * obsidian theme, lime accent, FADE wordmark, Solana wallets only. Pairs with the CSS skin
 * in components/auth/styles.ts.
 */

const { x1, y1, x2, y2 } = wordmark.bounds;
const logo = `<svg xmlns="http://www.w3.org/2000/svg" width="168" height="35" viewBox="${x1} ${y1} ${x2 - x1} ${y2 - y1}"><path d="${wordmark.d}" fill="#F3F4F6"/></svg>`;

export const PRIVY_APPEARANCE = {
  theme: "#07080A",
  accentColor: "#B8FF2C",
  logo: `data:image/svg+xml;utf8,${encodeURIComponent(logo)}`,
  landingHeader: "PICK A WALLET",
  walletChainType: "solana-only",
  walletList: ["detected_solana_wallets", "phantom", "solflare", "backpack", "jupiter", "wallet_connect_qr_solana"],
} satisfies NonNullable<PrivyClientConfig["appearance"]>;
