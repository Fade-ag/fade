import { clusterApiUrl, Connection } from "@solana/web3.js";
import type { Asset, PriceTick } from "@/lib/types";
import { describeError } from "./http";
import { env } from "./env";
import { HttpError } from "./errors";
import { fetchHermesPrices, fetchOnchainPrices, hermesConfig } from "./pyth";
import { solanaConnection } from "./solana";

export type PriceSource = "hermes" | "onchain";

export interface PricesResult {
  prices: Partial<Record<Asset, PriceTick>>;
  /** Where each returned price came from. */
  sources: Partial<Record<Asset, PriceSource>>;
}

const TTL_MS = 1_500;
const cache = new Map<Asset, { tick: PriceTick; source: PriceSource; at: number }>();
const inflight = new Map<string, Promise<PricesResult>>();
let publicConn: Connection | null = null;

/** Configured RPC, else the public cluster endpoint (prices are public data; keeps /api/price up without keys). */
function priceConnection(): Connection {
  try {
    return solanaConnection();
  } catch {
    const cluster = env("NEXT_PUBLIC_SOLANA_CLUSTER") === "mainnet-beta" ? "mainnet-beta" : "devnet";
    publicConn ??= new Connection(clusterApiUrl(cluster), "confirmed");
    return publicConn;
  }
}

async function load(assets: Asset[]): Promise<PricesResult> {
  const prices: Partial<Record<Asset, PriceTick>> = {};
  const sources: Partial<Record<Asset, PriceSource>> = {};
  const cfg = hermesConfig();
  if (cfg) {
    try {
      const got = await fetchHermesPrices(assets, cfg);
      for (const a of assets) {
        if (got[a]) {
          prices[a] = got[a];
          sources[a] = "hermes";
        }
      }
    } catch (e) {
      console.warn(`[prices] hermes failed, using onchain: ${describeError(e)}`);
    }
  }
  const missing = assets.filter((a) => !prices[a]);
  if (missing.length) {
    try {
      const got = await fetchOnchainPrices(priceConnection(), missing);
      for (const a of missing) {
        if (got[a]) {
          prices[a] = got[a];
          sources[a] = "onchain";
        }
      }
    } catch (e) {
      console.warn(`[prices] onchain failed: ${describeError(e)}`);
    }
  }
  const now = Date.now();
  for (const a of assets) if (prices[a]) cache.set(a, { tick: prices[a]!, source: sources[a]!, at: now });
  return { prices, sources };
}

/**
 * Latest Pyth prices for `assets`. Hermes (PYTH_API_KEY) first, then the sponsored onchain
 * PriceUpdateV2 accounts. Cached ~1.5s in-process; concurrent calls share one fetch.
 * Throws 502 when no requested asset could be priced.
 * Note: on devnet some sponsored feeds update rarely; check `publishTime` for freshness.
 */
export async function getPrices(assets: readonly Asset[]): Promise<PricesResult> {
  const want = [...new Set(assets)].sort();
  const now = Date.now();
  const result: PricesResult = { prices: {}, sources: {} };
  const stale: Asset[] = [];
  for (const a of want) {
    const hit = cache.get(a);
    if (hit && now - hit.at < TTL_MS) {
      result.prices[a] = hit.tick;
      result.sources[a] = hit.source;
    } else stale.push(a);
  }
  if (stale.length) {
    const key = stale.join(",");
    let p = inflight.get(key);
    if (!p) {
      p = load(stale).finally(() => inflight.delete(key));
      inflight.set(key, p);
    }
    const fresh = await p;
    Object.assign(result.prices, fresh.prices);
    Object.assign(result.sources, fresh.sources);
  }
  if (want.length && !Object.keys(result.prices).length) throw new HttpError(502, "price unavailable");
  return result;
}

/** One asset's latest tick, or null. */
export async function getPrice(asset: Asset): Promise<PriceTick | null> {
  try {
    return (await getPrices([asset])).prices[asset] ?? null;
  } catch {
    return null;
  }
}
