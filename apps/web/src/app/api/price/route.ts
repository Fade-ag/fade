import type { NextRequest } from "next/server";
import type { Asset } from "@/lib/types";
import { HttpError, route } from "@/lib/server/http";
import { getPrices } from "@/lib/server/prices";
import { ASSETS, isAsset } from "@/lib/server/pyth";

/** GET /api/price?assets=BTC,ETH -> {prices: {BTC: {price, conf, publishTime}}, sources}. CDN-cached ~2s. */
export const GET = route("price", async (req: NextRequest) => {
  const raw = req.nextUrl.searchParams.get("assets");
  const list = raw
    ? [...new Set(raw.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean))]
    : [...ASSETS];
  if (list.length === 0 || list.length > ASSETS.length) throw new HttpError(400, "assets: 1-5 of BTC,ETH,SOL,HYPE,DOGE");
  const bad = list.find((a) => !isAsset(a));
  if (bad) throw new HttpError(400, `unknown asset: ${bad.slice(0, 12)}`);

  const { prices, sources } = await getPrices(list as Asset[]);
  return Response.json(
    { prices, sources },
    { headers: { "Cache-Control": "public, max-age=1, s-maxage=2, stale-while-revalidate=8" } },
  );
});
