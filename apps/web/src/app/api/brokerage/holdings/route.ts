import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/portfolio/server/auth";
import { brokerageHoldings } from "@/lib/server/brokerage/snaptrade";
import { NO_STORE, route } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";

/**
 * GET /api/brokerage/holdings[?fresh=1] -> {state, holdings, accounts}. state: off (keys
 * missing) | unlinked | linked | error. Live from SnapTrade, cached 60s in memory, never stored.
 */
export const GET = route("brokerage/holdings", async (req: NextRequest) => {
  const user = await requireUser(req);
  enforceRateLimit(`brokerage-holdings:${user.userId}`, 30, 60_000);
  const fresh = req.nextUrl.searchParams.get("fresh") === "1";
  return Response.json(await brokerageHoldings(user.userId, { fresh }), { headers: NO_STORE });
});
