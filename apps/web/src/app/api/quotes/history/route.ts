import type { NextRequest } from "next/server";
import { quoteHistory } from "@/lib/quotes/server";
import { canonicalSymbol, QUOTE_RANGES, type QuoteRange } from "@/lib/quotes/types";
import { clientIp, HttpError, route } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";

/**
 * GET /api/quotes/history?symbol=Crypto.BTC/USD&range=24h -> {symbol, range, points: [unixSec, price][]}.
 * Real Pyth samples only; empty when the feed is outside our Pyth key. CDN-cached a minute.
 */
export const GET = route("quotes/history", async (req: NextRequest) => {
  enforceRateLimit(`quotes-history:${clientIp(req)}`, 60, 60_000);
  const sp = req.nextUrl.searchParams;
  const symbol = canonicalSymbol(sp.get("symbol") ?? "");
  if (!symbol) throw new HttpError(400, "symbol: a Pyth symbol like Crypto.BTC/USD");
  const range = (sp.get("range") ?? "24h") as QuoteRange;
  if (!QUOTE_RANGES.includes(range)) throw new HttpError(400, "range: 1h, 24h, 7d or all");
  const points = await quoteHistory(symbol, range);
  return Response.json(
    { symbol, range, points },
    { headers: { "Cache-Control": "public, max-age=30, s-maxage=60, stale-while-revalidate=300" } },
  );
});
