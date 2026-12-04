/**
 * Tiny in-process TTL cache with in-flight dedupe (per server instance; best effort on
 * serverless). Keeps the free tiers (Helius credits, Jupiter keyless, Pyth trial) cheap.
 */
export class TtlCache<V> {
  private map = new Map<string, { v: V; exp: number }>();
  private inflight = new Map<string, Promise<V>>();

  constructor(private readonly max = 1000) {}

  get(key: string): V | undefined {
    const hit = this.map.get(key);
    if (!hit || hit.exp <= Date.now()) return undefined;
    return hit.v;
  }

  /** Value even if expired (kept until evicted, for stale-on-error), or undefined. */
  peek(key: string): V | undefined {
    return this.map.get(key)?.v;
  }

  set(key: string, v: V, ttlMs: number) {
    if (this.map.size >= this.max) {
      const now = Date.now();
      for (const [k, e] of this.map) if (e.exp <= now) this.map.delete(k);
      while (this.map.size >= this.max) {
        const first = this.map.keys().next().value;
        if (first === undefined) break;
        this.map.delete(first);
      }
    }
    this.map.delete(key);
    this.map.set(key, { v, exp: Date.now() + ttlMs });
  }

  delete(key: string) {
    this.map.delete(key);
  }

  /** Cached value, or one shared load for concurrent callers. `ttl` may depend on the value. */
  async load(key: string, ttlMs: number | ((v: V) => number), loader: () => Promise<V>): Promise<V> {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    let p = this.inflight.get(key);
    if (!p) {
      p = loader()
        .then((v) => {
          this.set(key, v, typeof ttlMs === "function" ? ttlMs(v) : ttlMs);
          return v;
        })
        .finally(() => this.inflight.delete(key));
      this.inflight.set(key, p);
    }
    return p;
  }
}

/** Run `fn` over items with at most `limit` in flight. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
