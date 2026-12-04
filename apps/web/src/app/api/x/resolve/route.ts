import type { NextRequest } from "next/server";
import { clientIp, HttpError, route } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { parseTweetId, resolveTweet } from "@/lib/server/x";

/** GET /api/x/resolve?url=<x.com|twitter.com status url> -> {tweetId, handle, name, avatarUrl, text, createdAt}. */
export const GET = route("x/resolve", async (req: NextRequest) => {
  const url = req.nextUrl.searchParams.get("url") ?? "";
  if (!url || url.length > 500) throw new HttpError(400, "url: x.com or twitter.com post url required");
  const id = parseTweetId(url);
  if (!id) throw new HttpError(400, "url: not an x.com or twitter.com post url");
  enforceRateLimit(`xres:${clientIp(req)}`, 30, 60_000);
  const tweet = await resolveTweet(id);
  return Response.json(tweet, { headers: { "Cache-Control": "public, max-age=60, s-maxage=600, stale-while-revalidate=3600" } });
});
