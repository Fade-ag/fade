import type { Asset } from "@/lib/types";

/**
 * Holding -> tags for LIVE ACTION FOR YOUR BAGS. Tags are uppercase and match
 * `battles.asset` (BTC, ETH, SOL, HYPE, DOGE) and `market_reels.tags` (NVDA, FED, BTC…).
 */

export const BATTLE_ASSETS: readonly Asset[] = ["BTC", "ETH", "SOL", "HYPE", "DOGE"];

export function isBattleAsset(tag: string): tag is Asset {
  return (BATTLE_ASSETS as readonly string[]).includes(tag);
}

const STABLES = new Set([
  "USDC", "USDT", "PYUSD", "USDS", "USDE", "SUSDE", "USDG", "FDUSD", "DAI", "USD1", "USDH", "UXD", "EURC", "USDY", "AUSD", "USX", "USDSTAR",
]);
const SOL_LIKE = new Set([
  "SOL", "WSOL", "JITOSOL", "MSOL", "BSOL", "JUPSOL", "INF", "HSOL", "VSOL", "BNSOL", "DSOL", "STSOL", "JSOL", "PICOSOL", "SSOL",
  "BONKSOL", "HUBSOL", "STRONGSOL", "EDGESOL", "LAINESOL", "PWRSOL", "COMPASSSOL", "LST", "BBSOL", "ADRASOL",
]);
const BTC_LIKE = new Set(["BTC", "WBTC", "CBBTC", "TBTC", "ZBTC", "XBTC", "FBTC", "LBTC", "UBTC", "SOBTC"]);
const ETH_LIKE = new Set(["ETH", "WETH", "WEETH", "STETH", "WSTETH", "CBETH", "RETH"]);

/** Native SOL and wrapped SOL share one row. */
export const SOL_MINT = "So11111111111111111111111111111111111111112";

/**
 * Tags for a token symbol. Stablecoins have none; SOL LSTs and wrapped BTC/ETH map to the
 * battle asset; tokenized stocks (xStocks: `NVDAx`, mint starts with `Xs`) map to the ticker.
 */
export function tokenTags(symbol: string, mint?: string): string[] {
  const raw = symbol.trim().replace(/^\$/, "");
  const s = raw.toUpperCase();
  if (!s || STABLES.has(s)) return [];
  if (mint === SOL_MINT || SOL_LIKE.has(s)) return ["SOL"];
  if (BTC_LIKE.has(s)) return ["BTC"];
  if (ETH_LIKE.has(s)) return ["ETH"];
  if (s === "HYPE" || s === "WHYPE") return ["HYPE"];
  if (s === "DOGE" || s === "WDOGE") return ["DOGE"];
  if (/^[A-Z.]{1,6}x$/.test(raw) && mint?.startsWith("Xs")) return [raw.slice(0, -1).toUpperCase()];
  if (/^[A-Z0-9]{2,10}$/.test(s)) return [s];
  return [];
}

/** Battle asset whose live Pyth tick moves this token (for between-refresh re-pricing). */
export function tokenLiveAsset(symbol: string, mint?: string): Asset | null {
  const [tag] = tokenTags(symbol, mint);
  if (!tag || !isBattleAsset(tag)) return null;
  // LSTs and wrapped assets track their underlying closely; the ratio, not the level, is applied.
  return tag;
}

/** Unique tags across holdings, most valuable holding first. */
export function collectTags(holdings: { tags: string[]; value: number | null }[], limit = 12): string[] {
  const score = new Map<string, number>();
  for (const h of holdings) {
    for (const t of h.tags) score.set(t, (score.get(t) ?? 0) + Math.max(h.value ?? 0, 0) + 1e-6);
  }
  return [...score.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([t]) => t)
    .slice(0, limit);
}
