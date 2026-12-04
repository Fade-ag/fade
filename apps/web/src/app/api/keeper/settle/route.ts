import { z } from "zod";
import { env } from "@/lib/server/env";
import { clientIp, HttpError, NO_STORE, readBodyText, route, safeEqual, validate } from "@/lib/server/http";
import { keeperContext, settleSlug, sweep } from "@/lib/server/keeper";
import { enforceRateLimit } from "@/lib/server/rate-limit";

const Body = z.object({ slug: z.string().regex(/^[A-Za-z0-9]{4,16}$/, "4-16 letters or digits").optional() });

/**
 * POST /api/keeper/settle {slug?} -> {results}.
 * {slug}: settle one battle (open to anyone: settlement is permissionless and idempotent).
 * No slug + `x-cron-secret: CRON_SECRET`: sweep expired battles (pg_cron, every minute).
 */
export const POST = route("keeper/settle", async (req: Request) => {
  const header = req.headers.get("x-cron-secret");
  let cron = false;
  if (header !== null) {
    const secret = env("CRON_SECRET");
    if (!secret) throw new HttpError(503, "CRON_SECRET is not configured");
    if (!safeEqual(header, secret)) throw new HttpError(401, "invalid cron secret");
    cron = true;
  }

  const text = await readBodyText(req, 1024);
  let json: unknown = {};
  if (text.trim()) {
    try {
      json = JSON.parse(text);
    } catch {
      throw new HttpError(400, "invalid json");
    }
  }
  const { slug } = validate(Body, json);
  if (!slug && !cron) throw new HttpError(401, "x-cron-secret required for a sweep");
  if (!cron) enforceRateLimit(`settle:${clientIp(req)}`, 6, 60_000);

  const ctx = await keeperContext();
  const results = slug ? [await settleSlug(ctx, slug)] : await sweep(ctx);
  return Response.json({ results }, { headers: NO_STORE });
});
