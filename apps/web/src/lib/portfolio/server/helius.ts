import { env } from "@/lib/server/env";
import { describeError, HttpError } from "@/lib/server/http";
import { TtlCache } from "./cache";

/**
 * MAINNET fungible holdings through Helius DAS (server-only; the key never leaves the server).
 * `searchAssets` with `tokenType: "fungible"` is DAS's owner query without NFTs, so an
 * NFT-heavy wallet can't push its tokens off the first page. One call per wallet per minute.
 */

export interface RawToken {
  mint: string;
  /** Base units as a decimal string. */
  raw: string;
  decimals: number;
  symbol: string;
  name: string;
  /** Helius' own USD estimate (used only to decide which mints to price first). */
  heliusUsd: number | null;
}

export interface WalletRaw {
  owner: string;
  lamports: number;
  tokens: RawToken[];
  /** ms */
  fetchedAt: number;
}

const TTL_MS = 60_000;
const STALE_MS = 10 * 60_000;
const PAGE = 1000;
const MAX_PAGES = 2;

const cache = new TtlCache<WalletRaw>(500);

function endpoint(): string {
  const key = env("HELIUS_API_KEY");
  if (!key) throw new HttpError(503, "wallet data is not configured");
  return `https://mainnet.helius-rpc.com/?api-key=${key}`;
}

interface DasItem {
  id?: string;
  interface?: string;
  content?: { metadata?: { name?: string; symbol?: string } };
  token_info?: {
    balance?: number | string;
    decimals?: number;
    symbol?: string;
    price_info?: { total_price?: number };
  };
}

interface DasResult {
  total?: number;
  items?: DasItem[];
  nativeBalance?: { lamports?: number };
}

async function dasPage(owner: string, page: number): Promise<DasResult> {
  const res = await fetch(endpoint(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "portfolio",
      method: "searchAssets",
      params: {
        ownerAddress: owner,
        tokenType: "fungible",
        page,
        limit: PAGE,
        options: { showNativeBalance: true, showZeroBalance: false },
      },
    }),
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`helius das ${res.status}`);
  const body = (await res.json()) as { result?: DasResult; error?: { message?: string } };
  if (body.error || !body.result) throw new Error(`helius das error: ${body.error?.message ?? "no result"}`);
  return body.result;
}

function parseItems(items: DasItem[]): RawToken[] {
  const out: RawToken[] = [];
  for (const it of items) {
    const ti = it.token_info;
    if (!it.id || !ti) continue;
    const raw = typeof ti.balance === "number" ? BigInt(Math.trunc(ti.balance)) : ti.balance ? BigInt(ti.balance) : BigInt(0);
    if (raw <= BigInt(0)) continue;
    const decimals = Number.isInteger(ti.decimals) ? (ti.decimals as number) : 0;
    const symbol = (ti.symbol || it.content?.metadata?.symbol || "").trim().slice(0, 16);
    const name = (it.content?.metadata?.name || symbol).trim().slice(0, 48);
    const usd = ti.price_info?.total_price;
    out.push({
      mint: it.id,
      raw: raw.toString(),
      decimals,
      symbol,
      name,
      heliusUsd: typeof usd === "number" && Number.isFinite(usd) ? usd : null,
    });
  }
  return out;
}

async function load(owner: string): Promise<WalletRaw> {
  const first = await dasPage(owner, 1);
  let items = first.items ?? [];
  let last = items.length;
  for (let page = 2; page <= MAX_PAGES && last >= PAGE; page++) {
    const next = (await dasPage(owner, page)).items ?? [];
    items = items.concat(next);
    last = next.length;
  }
  return {
    owner,
    lamports: Number(first.nativeBalance?.lamports ?? 0) || 0,
    tokens: parseItems(items),
    fetchedAt: Date.now(),
  };
}

/** Fungible tokens + native SOL for one mainnet owner. Cached 60s; serves stale (≤10 min) on errors. */
export async function walletRaw(owner: string): Promise<WalletRaw> {
  try {
    return await cache.load(owner, TTL_MS, () => load(owner));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    const stale = cache.peek(owner);
    const usable = stale && Date.now() - stale.fetchedAt < STALE_MS;
    console.warn(`[portfolio] helius: ${describeError(e)}${usable ? " (serving stale)" : ""}`);
    if (usable) return stale;
    throw new HttpError(502, "wallet data unavailable");
  }
}
