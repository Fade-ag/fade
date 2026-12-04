import type { NextRequest } from "next/server";
import { syncReels } from "@/lib/reels/sync";
import { env } from "@/lib/server/env";
import { HttpError, NO_STORE, readBodyText, route, safeEqual } from "@/lib/server/http";

/** A discovery run pages all of Kalshi (~30 s); pg_net gives up after 55 s. */
export const maxDuration = 60;

/**
 * POST /api/cron/sync-kalshi  x-cron-secret: CRON_SECRET  (pg_cron, every 5 min)
 * Refreshes the Kalshi reel pool (live prices, 24h volume, ranks). At the top of the hour,
 * when the pool is thin, or with body {"discover": true} it first scans every open Kalshi
 * event for the most-traded markets. -> {synced, active} (+ scan stats on discovery runs).
 */
export const POST = route("cron/sync-kalshi", async (req: NextRequest) => {
  const secret = env("CRON_SECRET");
  if (!secret) throw new HttpError(503, "CRON_SECRET is not configured");
  if (!safeEqual(req.headers.get("x-cron-secret") ?? "", secret)) throw new HttpError(401, "unauthorized");

  let discover = false;
  try {
    discover = (JSON.parse((await readBodyText(req, 1024)) || "{}") as { discover?: unknown }).discover === true;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, "body must be JSON");
  }

  const { synced, active, scan } = await syncReels({ discover });
  if (scan?.partial) console.warn(`[api/cron/sync-kalshi] partial scan after ${scan.pages} pages: ${scan.error}`);
  return Response.json(
    { synced, active, ...(scan && { scan: { pages: scan.pages, events: scan.events, ms: scan.ms, partial: scan.partial } }) },
    { headers: NO_STORE },
  );
});
