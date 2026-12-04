import { describeError } from "@/lib/server/http";
import { TtlCache } from "./cache";

/**
 * Jupiter Price API v3 (keyless, free): `GET /price/v3?ids=<≤50 mints>` ->
 * `{[mint]: {usdPrice, priceChange24h, liquidity, decimals, blockId}}`. Mints Jupiter can't
 * price reliably (spam, untraded, flagged) are simply left out: that is the spam filter.
 * Keyless calls share a 5 per 10s bucket across api.jup.ag and lite-api.jup.ag, so every call
 * goes through one limiter and prices are cached per mint.
 */

export interface JupPrice {
  usd: number;
  /** percent, e.g. -3.6 */
  change24h: number | null;
  liquidity: number | null;
}

const BASES = ["https://api.jup.ag", "https://lite-api.jup.ag"];
const BATCH = 50;
const PRICE_TTL_MS = 30_000;
const UNPRICED_TTL_MS = 15 * 60_000;
const WINDOW_MS = 10_000;
const MAX_PER_WINDOW = 4;

/** mint -> price, or null = Jupiter has no reliable price for it. */
const prices = new TtlCache<JupPrice | null>(20_000);
const stamps: number[] = [];
let blockedUntil = 0;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits (up to maxWaitMs) for a slot in the shared rate window. */
async function slot(maxWaitMs: number): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  for (;;) {
    const now = Date.now();
    while (stamps.length && stamps[0]! <= now - WINDOW_MS) stamps.shift();
    if (now >= blockedUntil && stamps.length < MAX_PER_WINDOW) {
      stamps.push(now);
      return true;
    }
    const wait = Math.max(blockedUntil - now, stamps.length ? stamps[0]! + WINDOW_MS - now : 50, 20);
    if (now + wait > deadline) return false;
    await sleep(Math.min(wait + 10, 1_000));
  }
}

/** GET a Jupiter path, trying api.jup.ag then lite-api.jup.ag. null = no slot or both failed. */
async function jupGet<T>(path: string, maxWaitMs: number): Promise<T | null> {
  for (const base of BASES) {
    if (!(await slot(maxWaitMs))) return null;
    try {
      const res = await fetch(`${base}${path}`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(8_000),
        cache: "no-store",
      });
      if (res.status === 429) {
        const reset = Number(res.headers.get("x-ratelimit-reset"));
        blockedUntil = Number.isFinite(reset) && reset > Date.now() / 1000 ? reset * 1000 + 250 : Date.now() + WINDOW_MS;
        return null; // both hosts share the bucket
      }
      if (!res.ok) throw new Error(`jupiter ${res.status}`);
      return (await res.json()) as T;
    } catch (e) {
      console.warn(`[portfolio] jupiter ${path.split("?")[0]}: ${describeError(e)}`);
    }
  }
  return null;
}

type PriceBody = Record<string, { usdPrice?: number; priceChange24h?: number | null; liquidity?: number | null } | null>;

/**
 * Prices for `mints` (order = priority). Cached mints cost nothing; at most `maxBatches`
 * uncached batches of 50 are fetched per call. Result: price, null (unpriced), or undefined
 * (not fetched this round: rate budget spent).
 */
export async function jupiterPrices(
  mints: string[],
  { maxBatches = 4, maxWaitMs = 2_500 }: { maxBatches?: number; maxWaitMs?: number } = {},
): Promise<Map<string, JupPrice | null | undefined>> {
  const out = new Map<string, JupPrice | null | undefined>();
  const missing: string[] = [];
  for (const m of new Set(mints)) {
    const hit = prices.get(m);
    if (hit !== undefined) out.set(m, hit);
    else missing.push(m);
  }
  const batches: string[][] = [];
  for (let i = 0; i < missing.length && batches.length < maxBatches; i += BATCH) batches.push(missing.slice(i, i + BATCH));

  await Promise.all(
    batches.map(async (ids) => {
      const body = await jupGet<PriceBody>(`/price/v3?ids=${ids.join(",")}`, maxWaitMs);
      if (!body) {
        // Serve a recently expired price rather than nothing.
        for (const m of ids) out.set(m, prices.peek(m));
        return;
      }
      for (const m of ids) {
        const p = body[m];
        const usd = Number(p?.usdPrice);
        if (p && Number.isFinite(usd) && usd > 0) {
          const ch = Number(p.priceChange24h);
          const liq = Number(p.liquidity);
          const v: JupPrice = {
            usd,
            change24h: Number.isFinite(ch) ? ch : null,
            liquidity: Number.isFinite(liq) ? liq : null,
          };
          prices.set(m, v, PRICE_TTL_MS);
          out.set(m, v);
        } else {
          prices.set(m, null, UNPRICED_TTL_MS);
          out.set(m, null);
        }
      }
    }),
  );
  for (const m of missing) if (!out.has(m)) out.set(m, prices.peek(m));
  return out;
}

// ---------------------------------------------------------------------------
// Tokenized stocks (xStocks on Solana): NVDA -> NVDAx mint, for when Pyth equity feeds
// aren't available on our key. Verified on Jupiter 2026-12-03.
// ---------------------------------------------------------------------------

export interface XStock {
  mint: string;
  name: string;
}

const XSTOCK_SEEDS: Record<string, XStock> = {
  NVDA: { mint: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", name: "NVIDIA" },
  TSLA: { mint: "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB", name: "Tesla" },
  PLTR: { mint: "XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4", name: "Palantir" },
  COIN: { mint: "Xs7ZdzSHLU9ftNJsii5fCeJhoRWSC32SQGzGQtePxNu", name: "Coinbase" },
};

const xstocks = new TtlCache<XStock | null>(500);

interface TokenHit {
  id?: string;
  symbol?: string;
  name?: string;
  isVerified?: boolean;
  tags?: string[];
}

/** The verified xStock for a US ticker (`NVDA` -> `NVDAx`), or null. Cached 24h (misses 6h). */
export async function xstockFor(ticker: string): Promise<XStock | null> {
  const t = ticker.toUpperCase();
  if (XSTOCK_SEEDS[t]) return XSTOCK_SEEDS[t]!;
  const hit = xstocks.get(t);
  if (hit !== undefined) return hit;
  const body = await jupGet<TokenHit[]>(`/tokens/v2/search?query=${encodeURIComponent(`${t}x`)}`, 2_500);
  if (!body) return null; // rate budget spent: try again next time, don't cache
  const found = body.find(
    (x) => x.symbol === `${t}x` && x.isVerified === true && (x.tags ?? []).includes("xstocks") && typeof x.id === "string",
  );
  const v = found ? { mint: found.id!, name: (found.name ?? t).replace(/\s*xStock$/i, "") } : null;
  xstocks.set(t, v, v ? 24 * 3600_000 : 6 * 3600_000);
  return v;
}
