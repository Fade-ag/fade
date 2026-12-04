import type { NextRequest } from "next/server";
import { bagsFor, normalizeTags } from "@/lib/portfolio/server/bags";
import { clientIp, HttpError, route } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";

/**
 * GET /api/portfolio/bags?tags=SOL,NVDA -> {items: BagItem[]}: live battles on those assets,
 * Kalshi reels tagged with them, and CALL cards for battle assets with nothing live.
 */
export const GET = route("portfolio/bags", async (req: NextRequest) => {
  enforceRateLimit(`portfolio-bags:${clientIp(req)}`, 60, 60_000);
  const tags = normalizeTags((req.nextUrl.searchParams.get("tags") ?? "").split(","));
  if (!tags.length) throw new HttpError(400, "tags: 1-12 tickers");
  return Response.json(
    { items: await bagsFor(tags) },
    { headers: { "Cache-Control": "public, max-age=5, s-maxage=15, stale-while-revalidate=60" } },
  );
});
