import type { NextRequest } from "next/server";
import { env } from "@/lib/server/env";
import { HttpError, NO_STORE, route, safeEqual } from "@/lib/server/http";
import { liveDb } from "@/lib/server/live/config";
import { getPrices } from "@/lib/server/prices";
import { ASSETS } from "@/lib/server/pyth";

const KEEP_DAYS = 30;

/**
 * POST /api/live/ticks  x-cron-secret: CRON_SECRET  (pg_cron, every minute)
 * Writes one price_ticks row per asset at its Pyth publish time (duplicates ignored), and once
 * an hour prunes ticks older than 30 days. -> {written, assets}.
 */
export const POST = route("live/ticks", async (req: NextRequest) => {
  const secret = env("CRON_SECRET");
  if (!secret) throw new HttpError(503, "CRON_SECRET is not configured");
  if (!safeEqual(req.headers.get("x-cron-secret") ?? "", secret)) throw new HttpError(401, "unauthorized");
  const sb = liveDb();

  const { prices } = await getPrices(ASSETS);
  const nowMs = Date.now();
  const rows = ASSETS.flatMap((asset) => {
    const t = prices[asset];
    if (!t || !Number.isFinite(t.price) || t.price <= 0) return [];
    const ms = t.publishTime * 1000;
    if (!Number.isFinite(ms) || ms <= 0 || ms > nowMs + 60_000) return [];
    return [{ asset, ts: new Date(ms).toISOString(), price: t.price }];
  });
  if (rows.length) {
    const { error } = await sb.from("price_ticks").upsert(rows, { onConflict: "asset,ts", ignoreDuplicates: true });
    if (error) throw new Error(`price_ticks upsert failed: ${error.message}`);
  }

  if (new Date(nowMs).getUTCMinutes() === 0) {
    const cutoff = new Date(nowMs - KEEP_DAYS * 86_400_000).toISOString();
    for (const asset of ASSETS) {
      const { error } = await sb.from("price_ticks").delete().eq("asset", asset).lt("ts", cutoff);
      if (error) console.warn(`[api/live/ticks] prune ${asset} failed: ${error.message}`);
    }
  }

  return Response.json({ written: rows.length, assets: rows.map((r) => r.asset) }, { headers: NO_STORE });
});
