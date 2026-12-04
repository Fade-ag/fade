import type { NextRequest } from "next/server";
import { clientIp, HttpError, route } from "@/lib/server/http";
import { ASSETS, isAsset } from "@/lib/server/pyth";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { supabaseServerRead } from "@/lib/supabase/server";

const MAX_POINTS = 500;
const MAX_SPAN_S = 31 * 24 * 3600;

/** Unix seconds from a query param (seconds or milliseconds), or null. */
function unixSec(raw: string | null): number | null {
  if (raw == null || !raw.trim()) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n > 1e12 ? n / 1000 : n;
}

/**
 * GET /api/live/history?asset=BTC&from=<unix s>[&to=<unix s>] -> {points: [[unixSec, price], ...]}.
 * Stored Pyth ticks (one per asset per minute), downsampled server-side to <= 500 points
 * (last tick in each time bucket). Empty when nothing is stored yet; 503 without Supabase.
 */
export const GET = route("live/history", async (req: NextRequest) => {
  const q = req.nextUrl.searchParams;
  const asset = (q.get("asset") ?? "").trim().toUpperCase();
  if (!isAsset(asset)) throw new HttpError(400, `asset: one of ${ASSETS.join(",")}`);
  const now = Date.now() / 1000;
  const from = unixSec(q.get("from"));
  if (from == null) throw new HttpError(400, "from: unix seconds");
  const to = Math.min(unixSec(q.get("to")) ?? now, now);
  if (from >= to) return Response.json({ points: [] }, { headers: { "Cache-Control": "public, max-age=5" } });
  if (to - from > MAX_SPAN_S) throw new HttpError(400, "range too long (max 31 days)");
  enforceRateLimit(`live-history:${clientIp(req)}`, 60, 60_000);

  const sb = supabaseServerRead();
  if (!sb) throw new HttpError(503, "live layer offline");
  const { data, error } = await sb.rpc("price_history", {
    p_asset: asset,
    p_from: new Date(from * 1000).toISOString(),
    p_to: new Date(to * 1000).toISOString(),
    p_max: MAX_POINTS,
  });
  if (error) throw new Error(`price_history failed: ${error.message}`);

  const points: [number, number][] = [];
  for (const r of (data ?? []) as { ts: unknown; price: unknown }[]) {
    const t = Date.parse(String(r.ts)) / 1000;
    const p = Number(r.price);
    if (Number.isFinite(t) && Number.isFinite(p) && p > 0) points.push([t, p]);
  }
  points.sort((a, b) => a[0] - b[0]);

  // A closed range never changes; an open one gains a tick per minute.
  const closed = now - to > 120;
  return Response.json(
    { points },
    {
      headers: {
        "Cache-Control": closed
          ? "public, max-age=300, s-maxage=86400"
          : "public, max-age=0, s-maxage=15, stale-while-revalidate=45",
      },
    },
  );
});
