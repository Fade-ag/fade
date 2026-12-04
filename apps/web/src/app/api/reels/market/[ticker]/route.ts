import type { NextRequest } from "next/server";
import { liveMarket, TICKER_RE } from "@/lib/reels/market";
import { clientIp, HttpError, route } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";

/**
 * GET /api/reels/market/[ticker] -> LiveMarket: what YES / NO cost on Kalshi now, plus the
 * market's title and Kalshi link. Any Kalshi ticker, in the feed or not. CDN-cached 10 s.
 */
export const GET = route("reels/market", async (req: NextRequest, ctx: RouteContext<"/api/reels/market/[ticker]">) => {
  const { ticker: raw } = await ctx.params;
  const ticker = decodeURIComponent(raw).toUpperCase();
  if (!TICKER_RE.test(ticker)) throw new HttpError(400, "invalid ticker");
  enforceRateLimit(`reels-market:${clientIp(req)}`, 120, 60_000);

  const market = await liveMarket(ticker);
  if (!market) throw new HttpError(404, "unknown market");
  return Response.json(market, { headers: { "Cache-Control": "public, max-age=0, s-maxage=10, stale-while-revalidate=20" } });
});
