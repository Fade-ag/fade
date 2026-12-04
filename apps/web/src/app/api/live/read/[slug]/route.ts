import type { NextRequest } from "next/server";
import { clientIp, HttpError, route } from "@/lib/server/http";
import { SLUG_RE } from "@/lib/server/live/config";
import { getBattleRead } from "@/lib/server/live/read";
import { enforceRateLimit } from "@/lib/server/rate-limit";

/**
 * GET /api/live/read/[slug] -> {signals, verdict, tags, lean, ai, final, updatedAt}.
 * ai = Claude wrote verdict/tags (badge AI READ); false = rules only (badge SIGNAL).
 * 404 unknown battle, 503 when Supabase isn't configured.
 */
export const GET = route("live/read", async (req: NextRequest, ctx: RouteContext<"/api/live/read/[slug]">) => {
  const { slug } = await ctx.params;
  if (!SLUG_RE.test(slug)) throw new HttpError(400, "invalid slug");
  enforceRateLimit(`live-read:${clientIp(req)}`, 120, 60_000);

  const { read, maxAge } = await getBattleRead(slug);
  return Response.json(read, {
    headers: { "Cache-Control": `public, max-age=0, s-maxage=${maxAge}, stale-while-revalidate=${maxAge}` },
  });
});
