import type { NextRequest } from "next/server";
import { getPythQuotes } from "@/lib/quotes/server";
import { canonicalSymbol, MAX_QUOTE_SYMBOLS } from "@/lib/quotes/types";
import { clientIp, HttpError, route } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";

/**
 * GET /api/quotes?symbols=Crypto.BTC/USD,Equity.US.NVDA/USD,TSLA
 * -> {quotes: PythQuote[], invalid: string[]}. Any Pyth symbol (bare tickers: battle assets
 * are crypto, the rest US equities). Real prices only; `price: null` when none exists right now.
 * CDN-cached a few seconds.
 */
export const GET = route("quotes", async (req: NextRequest) => {
  enforceRateLimit(`quotes:${clientIp(req)}`, 240, 60_000);
  const raw = req.nextUrl.searchParams.get("symbols") ?? "";
  const list = [...new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))];
  if (!list.length) throw new HttpError(400, `symbols: 1-${MAX_QUOTE_SYMBOLS} Pyth symbols`);
  if (list.length > MAX_QUOTE_SYMBOLS) throw new HttpError(400, `symbols: at most ${MAX_QUOTE_SYMBOLS}`);
  const invalid = list.filter((s) => !canonicalSymbol(s)).map((s) => s.slice(0, 40));
  const quotes = await getPythQuotes(list);
  return Response.json(
    { quotes, invalid },
    { headers: { "Cache-Control": "public, max-age=2, s-maxage=4, stale-while-revalidate=20" } },
  );
});
