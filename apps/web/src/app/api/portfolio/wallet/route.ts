import type { NextRequest } from "next/server";
import { fadeCountsInNetWorth, totalsOf } from "@/lib/portfolio/math";
import { BASE58, walletHoldings } from "@/lib/portfolio/server/wallet";
import { clientIp, HttpError, route } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";

/**
 * GET /api/portfolio/wallet?address=<base58> -> {address, holdings, totals}: any mainnet
 * wallet's tokens + SOL, priced by Jupiter. Public data; nothing is stored (60s memory cache).
 */
export const GET = route("portfolio/wallet", async (req: NextRequest) => {
  enforceRateLimit(`portfolio-wallet:${clientIp(req)}`, 10, 60_000);
  const address = (req.nextUrl.searchParams.get("address") ?? "").trim();
  if (!BASE58.test(address)) throw new HttpError(400, "address: a Solana address");
  const { holdings, failed } = await walletHoldings([address]);
  if (failed) throw new HttpError(502, "wallet data unavailable");
  return Response.json(
    { address, holdings, totals: totalsOf(holdings, { countFade: fadeCountsInNetWorth(null) }) },
    { headers: { "Cache-Control": "private, max-age=30" } },
  );
});
