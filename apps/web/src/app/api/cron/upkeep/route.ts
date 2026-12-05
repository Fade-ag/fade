import { env } from "@/lib/server/env";
import { HttpError, NO_STORE, route, safeEqual } from "@/lib/server/http";
import { upkeepPass } from "@/lib/server/upkeep";

/** Up to three SOL transfers and one create, each confirmed by polling; pg_net waits 55 s. */
export const maxDuration = 60;

/**
 * POST /api/cron/upkeep  x-cron-secret: CRON_SECRET  (pg_cron, every 5 min)
 * Keeps the devnet demo running with nobody at a terminal (lib/server/upkeep.ts): tops up the faucet, keeper and
 * admin wallets from whichever of them holds spare SOL (QuickNode claims land on the keeper), and keeps six KOL
 * battles taking bets. Refuses mainnet. -> {balances, moved, notes, kol, mirrored}
 */
export const POST = route("cron/upkeep", async (req: Request) => {
  const header = req.headers.get("x-cron-secret");
  if (header === null) throw new HttpError(401, "x-cron-secret required");
  const secret = env("CRON_SECRET");
  if (!secret) throw new HttpError(503, "CRON_SECRET is not configured");
  if (!safeEqual(header, secret)) throw new HttpError(401, "invalid cron secret");

  return Response.json(await upkeepPass(), { headers: NO_STORE });
});
