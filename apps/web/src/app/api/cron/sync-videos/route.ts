import type { NextRequest } from "next/server";
import { env } from "@/lib/server/env";
import { HttpError, NO_STORE, route, safeEqual } from "@/lib/server/http";
import { syncVideos } from "@/lib/video/sync";

/** Seven feeds + five oEmbed checks, each with a short timeout; pg_net waits 55 s. */
export const maxDuration = 60;

/**
 * POST /api/cron/sync-videos  x-cron-secret: CRON_SECRET  (pg_cron, every 15 min)
 * Reads the allowlisted channels' Shorts feeds, tags and pairs new clips (Kalshi market, else
 * a priced Pyth ticker, else dropped), checks each new one with oEmbed once, upserts
 * video_reels, re-pairs known clips and retires anything older than 72h.
 */
export const POST = route("cron/sync-videos", async (req: NextRequest) => {
  const secret = env("CRON_SECRET");
  if (!secret) throw new HttpError(503, "CRON_SECRET is not configured");
  if (!safeEqual(req.headers.get("x-cron-secret") ?? "", secret)) throw new HttpError(401, "unauthorized");

  const result = await syncVideos();
  if (result.feedErrors.length) console.warn(`[api/cron/sync-videos] feeds: ${result.feedErrors.join("; ")}`);
  return Response.json(result, { headers: NO_STORE });
});
