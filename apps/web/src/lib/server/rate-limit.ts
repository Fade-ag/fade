import { HttpError } from "./errors";

/**
 * In-memory fixed-window rate limiter. Per server instance (best effort on serverless):
 * good enough to blunt abuse of the RPC proxy, faucet and resolvers. Durable limits
 * (the faucet's per-wallet window) live in Postgres.
 */

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const MAX_KEYS = 20_000;

function sweep(now: number) {
  for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  // Still too big (a flood of unique keys): drop the oldest entries.
  if (buckets.size > MAX_KEYS) {
    const extra = buckets.size - MAX_KEYS;
    let i = 0;
    for (const k of buckets.keys()) {
      if (i++ >= extra) break;
      buckets.delete(k);
    }
  }
}

export interface RateResult {
  ok: boolean;
  remaining: number;
  /** Seconds until the window resets. */
  retryAfter: number;
}

/** Counts `cost` hits against `key`; at most `limit` per `windowMs`. */
export function rateLimit(key: string, limit: number, windowMs: number, cost = 1): RateResult {
  const now = Date.now();
  if (buckets.size > MAX_KEYS / 2) sweep(now);
  let b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    b = { count: 0, resetAt: now + windowMs };
    buckets.set(key, b);
  }
  const retryAfter = Math.max(1, Math.ceil((b.resetAt - now) / 1000));
  if (b.count + cost > limit) return { ok: false, remaining: Math.max(0, limit - b.count), retryAfter };
  b.count += cost;
  return { ok: true, remaining: limit - b.count, retryAfter };
}

/** Throws a 429 (with Retry-After) when over the limit. */
export function enforceRateLimit(key: string, limit: number, windowMs: number, cost = 1, message = "too many requests") {
  const r = rateLimit(key, limit, windowMs, cost);
  if (!r.ok) throw new HttpError(429, message, { "Retry-After": String(r.retryAfter) });
  return r;
}

/** Undo a hit (e.g. the action failed and should not count). */
export function refundRateLimit(key: string, cost = 1) {
  const b = buckets.get(key);
  if (b) b.count = Math.max(0, b.count - cost);
}
