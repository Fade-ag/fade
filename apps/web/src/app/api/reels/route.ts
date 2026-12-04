import { connection, type NextRequest } from "next/server";
import { listReels } from "@/lib/reels/server";
import { route } from "@/lib/server/http";

/**
 * GET /api/reels?tag=NVDA -> {reels, tag, matched}. Kalshi reels for the LIVE feed in rank
 * order (rows change when the 5-min sync runs). CDN-cached 15 s.
 */
export const GET = route("reels", async (req: NextRequest) => {
  await connection(); // request-time data: never prerender
  const data = await listReels(req.nextUrl.searchParams.get("tag"));
  return Response.json(data, { headers: { "Cache-Control": "public, max-age=0, s-maxage=15, stale-while-revalidate=45" } });
});
