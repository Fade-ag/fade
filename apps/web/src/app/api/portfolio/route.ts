import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/portfolio/server/auth";
import { loadPortfolio } from "@/lib/portfolio/server/portfolio";
import { NO_STORE, route } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";

/**
 * GET /api/portfolio[?fresh=1] -> PortfolioResponse (lib/portfolio/types.ts).
 * `Authorization: Bearer <Privy identity token>`. Private: never cached.
 */
export const GET = route("portfolio", async (req: NextRequest) => {
  const user = await requireUser(req);
  enforceRateLimit(`portfolio:${user.userId}`, 30, 60_000);
  const fresh = req.nextUrl.searchParams.get("fresh") === "1";
  return Response.json(await loadPortfolio(user, { fresh }), { headers: NO_STORE });
});
