import { route } from "@/lib/server/http";
import { getVideoFeed } from "@/lib/video/server";

/**
 * GET /api/videos -> {videos: VideoReelRow[], live: LiveStream} (lib/video/types.ts).
 * videos: active clips from the last 72h, ranked by pairing weight and recency (never views),
 * Kalshi pairs joined with the stored market. live: the LIVE NEWS stream sources in order + the
 * markets and Pyth symbols for its ticking bar. Server-cached 60 s, CDN 60 s.
 */
export const GET = route("videos", async () => {
  const feed = await getVideoFeed();
  return Response.json(feed, {
    headers: { "Cache-Control": "public, max-age=15, s-maxage=60, stale-while-revalidate=240" },
  });
});
