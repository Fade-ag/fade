import { z } from "zod";
import { clientIp, NO_STORE, parseBody, route } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { parsePubkey } from "@/lib/server/solana";
import { syncBattle } from "@/lib/server/sync";

const base58 = /^[1-9A-HJ-NP-Za-km-z]+$/;

const Body = z.object({
  slug: z.string().regex(/^[A-Za-z0-9]{4,16}$/, "4-16 letters or digits"),
  wallet: z
    .string()
    .regex(base58, "not a wallet address")
    .min(32)
    .max(44)
    .refine((w) => parsePubkey(w) !== null, "not a wallet address")
    .optional(),
  signature: z.string().regex(base58, "not a transaction signature").min(64).max(90).optional(),
});

/** POST /api/sync {slug, wallet?, signature?} -> {battle}. Reads the chain, upserts Supabase. Idempotent. */
export const POST = route("sync", async (req: Request) => {
  const { slug, wallet, signature } = await parseBody(req, Body, 2048);
  enforceRateLimit(`sync:${clientIp(req)}`, 60, 60_000);
  const battle = await syncBattle(slug, { wallet, signature });
  return Response.json({ battle }, { headers: NO_STORE });
});
