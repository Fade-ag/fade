/**
 * Shared Pyth quote layer (docs/CONTRACT.md "Video news" + "Reels + Portfolio").
 * Symbols are Pyth symbols: `Crypto.BTC/USD`, `Equity.US.NVDA/USD`, `FX.EUR/USD`, `Metal.XAU/USD`.
 * Bare tickers are accepted too: BTC/ETH/SOL/HYPE/DOGE -> `Crypto.X/USD`, anything else ->
 * `Equity.US.X/USD`. Pure and isomorphic.
 */

export type QuoteKind = "crypto" | "equity" | "other";
/** "24/7" = crypto; open/closed = the instrument's exchange session (Pyth schedule). */
export type QuoteMarket = "open" | "closed" | "24/7";
/**
 * pyth   = the Pyth feed itself
 * xstock = the stock's tokenized version on Solana (verified xStock, Jupiter price), used
 *          while our Pyth key isn't entitled to that equity feed
 */
export type QuoteSource = "pyth" | "xstock";

export interface PythQuote {
  /** Canonical Pyth symbol, the key in every map. */
  symbol: string;
  /** Display ticker: BTC, NVDA, EUR/USD. */
  ticker: string;
  kind: QuoteKind;
  /** "NVIDIA CORP", "BTC". */
  name: string;
  /** USD (quote currency) price; null = no real price available right now. */
  price: number | null;
  /** 24h change in percent (1.5 = +1.5%). */
  change24hPct: number | null;
  /** null = session unknown right now (Pyth metadata unreachable). */
  market: QuoteMarket | null;
  source: QuoteSource | null;
  /** Unix seconds of the price. */
  at: number | null;
}

/** Chart ranges for GET /api/quotes/history (and the portfolio chart pills). */
export type QuoteRange = "1h" | "24h" | "7d" | "all";
export const QUOTE_RANGES: readonly QuoteRange[] = ["1h", "24h", "7d", "all"];

/** At most this many symbols per GET /api/quotes. */
export const MAX_QUOTE_SYMBOLS = 40;

const BATTLE = new Set(["BTC", "ETH", "SOL", "HYPE", "DOGE"]);
const PREFIXES: Record<string, string> = {
  crypto: "Crypto",
  equity: "Equity",
  fx: "FX",
  metal: "Metal",
  commodities: "Commodities",
  rates: "Rates",
};
const FULL = /^([A-Za-z]+)\.([A-Za-z0-9.\-_]{1,24})\/([A-Za-z]{3,5})$/;
const BARE = /^\$?([A-Za-z][A-Za-z0-9.]{0,9})$/;

/** Canonical Pyth symbol for a symbol or bare ticker, or null when it isn't one. */
export function canonicalSymbol(raw: string): string | null {
  const s = raw.trim();
  if (!s || s.length > 40) return null;
  const full = FULL.exec(s);
  if (full) {
    const prefix = PREFIXES[full[1]!.toLowerCase()];
    if (!prefix) return null;
    let body = full[2]!.toUpperCase();
    if (prefix === "Equity") {
      // Equity.US.NVDA -> keep the market segment as "US"
      const parts = body.split(".");
      if (parts.length < 2) return null;
      body = `${parts[0]}.${parts.slice(1).join(".")}`;
    }
    return `${prefix}.${body}/${full[3]!.toUpperCase()}`;
  }
  const bare = BARE.exec(s);
  if (!bare) return null;
  const t = bare[1]!.toUpperCase();
  return BATTLE.has(t) ? `Crypto.${t}/USD` : `Equity.US.${t}/USD`;
}

export function kindOf(symbol: string): QuoteKind {
  if (symbol.startsWith("Crypto.")) return "crypto";
  if (symbol.startsWith("Equity.")) return "equity";
  return "other";
}

/** Display ticker: `Crypto.BTC/USD` -> BTC, `Equity.US.NVDA/USD` -> NVDA, `FX.EUR/USD` -> EUR/USD. */
export function tickerOf(symbol: string): string {
  const m = FULL.exec(symbol);
  if (!m) return symbol;
  const [, prefix, body, quote] = m;
  if (prefix === "Crypto") return body!;
  if (prefix === "Equity") return body!.split(".").slice(1).join(".");
  if (prefix === "FX") return `${body}/${quote}`;
  return body!;
}

/** Pyth symbol for a watchlist ticker (battle assets are crypto, the rest US equities). */
export function symbolForTicker(ticker: string): string {
  const t = ticker.toUpperCase();
  return BATTLE.has(t) ? `Crypto.${t}/USD` : `Equity.US.${t}/USD`;
}
