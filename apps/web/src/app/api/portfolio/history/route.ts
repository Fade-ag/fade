import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/portfolio/server/auth";
import { snapshotHistory } from "@/lib/portfolio/server/snapshots";
import { RANGES, type Range } from "@/lib/portfolio/types";
import { HttpError, NO_STORE, route } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";

/** GET /api/portfolio/history?range=1h|24h|7d|all -> {range, points: [unixSec, usd][]} from saved snapshots. Authed. */
export const GET = route("portfolio/history", async (req: NextRequest) => {
  const user = await requireUser(req);
  enforceRateLimit(`portfolio-history:${user.userId}`, 60, 60_000);
  const range = (req.nextUrl.searchParams.get("range") ?? "24h") as Range;
  if (!RANGES.some((r) => r.id === range)) throw new HttpError(400, "range: 1h, 24h, 7d or all");
  return Response.json({ range, points: await snapshotHistory(user.userId, range) }, { headers: NO_STORE });
});
