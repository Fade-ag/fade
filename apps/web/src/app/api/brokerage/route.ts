import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/portfolio/server/auth";
import { brokerageConfigured, disconnect } from "@/lib/server/brokerage/snaptrade";
import { HttpError, NO_STORE, route } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";

/** DELETE /api/brokerage -> {removed}: deletes the user's SnapTrade user (every connection) and our link. */
export const DELETE = route("brokerage", async (req: NextRequest) => {
  if (!brokerageConfigured()) throw new HttpError(503, "brokerage not configured");
  const user = await requireUser(req);
  enforceRateLimit(`brokerage-delete:${user.userId}`, 5, 10 * 60_000);
  return Response.json({ removed: await disconnect(user.userId) }, { headers: NO_STORE });
});
