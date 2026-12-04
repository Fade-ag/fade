import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/portfolio/server/auth";
import { brokerageConfigured, connectUrl } from "@/lib/server/brokerage/snaptrade";
import { HttpError, NO_STORE, route } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";

/**
 * POST /api/brokerage/connect -> {url}: SnapTrade's read-only Connection Portal (expires in
 * 5 min), returning to /portfolio?brokerage=linked. Registers the user's SnapTrade user once.
 */
export const POST = route("brokerage/connect", async (req: NextRequest) => {
  if (!brokerageConfigured()) throw new HttpError(503, "brokerage not configured");
  const user = await requireUser(req);
  enforceRateLimit(`brokerage-connect:${user.userId}`, 10, 10 * 60_000);
  const url = await connectUrl(user.userId, req.nextUrl.origin);
  return Response.json({ url }, { headers: NO_STORE });
});
