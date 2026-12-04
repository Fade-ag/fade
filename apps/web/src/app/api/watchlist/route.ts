import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/portfolio/server/auth";
import { addTicker, getWatchlist, normalizeTicker, removeTicker } from "@/lib/portfolio/server/watchlist";
import { HttpError, NO_STORE, parseBody, route } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";

/**
 * The signed-in user's watchlist (`Authorization: Bearer <Privy identity token>`).
 * GET -> {tickers, isDefault}; POST {ticker} adds one with a live price; DELETE ?ticker= removes one.
 */

const Body = z.object({ ticker: z.string().trim().max(12) });

function ticker(raw: unknown): string {
  const t = normalizeTicker(raw);
  if (!t) throw new HttpError(400, "ticker: 1-10 letters, digits or dots");
  return t;
}

export const GET = route("watchlist", async (req: NextRequest) => {
  const user = await requireUser(req);
  return Response.json(await getWatchlist(user.userId), { headers: NO_STORE });
});

export const POST = route("watchlist", async (req: NextRequest) => {
  const user = await requireUser(req);
  enforceRateLimit(`watchlist:${user.userId}`, 30, 60_000);
  const body = await parseBody(req, Body, 512);
  return Response.json(await addTicker(user.userId, ticker(body.ticker)), { headers: NO_STORE });
});

export const DELETE = route("watchlist", async (req: NextRequest) => {
  const user = await requireUser(req);
  enforceRateLimit(`watchlist:${user.userId}`, 30, 60_000);
  return Response.json(await removeTicker(user.userId, ticker(req.nextUrl.searchParams.get("ticker"))), {
    headers: NO_STORE,
  });
});
