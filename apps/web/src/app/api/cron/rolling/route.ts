import { env } from "@/lib/server/env";
import { HttpError, NO_STORE, route, safeEqual } from "@/lib/server/http";
import { rollingPass } from "@/lib/server/rolling";

/** Up to three create transactions, each confirmed by polling; pg_net waits 55 s. */
export const maxDuration = 60;

/**
 * POST /api/cron/rolling  x-cron-secret: CRON_SECRET  (pg_cron, every 5 min)
 * 1H BLITZ without a terminal: keeps one keeper-created hourly battle taking bets on SOL, BTC and ETH, as
 * scripts/rolling-markets.ts does in hourly mode (lib/server/rolling.ts). No house seeding, no claims.
 * Refuses mainnet; creates nothing while the keeper holds under 0.01 SOL. Idempotent: a run with every
 * asset covered creates nothing. -> {created, skipped: [{asset, reason}], mirrored}
 */
export const POST = route("cron/rolling", async (req: Request) => {
  const header = req.headers.get("x-cron-secret");
  if (header === null) throw new HttpError(401, "x-cron-secret required");
  const secret = env("CRON_SECRET");
  if (!secret) throw new HttpError(503, "CRON_SECRET is not configured");
  if (!safeEqual(header, secret)) throw new HttpError(401, "invalid cron secret");

  return Response.json(await rollingPass(), { headers: NO_STORE });
});
