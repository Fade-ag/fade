import type { NextRequest } from "next/server";
import { z } from "zod";
import { normalizeMessage } from "@/lib/live/shape";
import { clientIp, HttpError, NO_STORE, readJson, route, validate } from "@/lib/server/http";
import { liveDb, SLUG_RE } from "@/lib/server/live/config";
import { charLength, cleanChatBody } from "@/lib/server/live/text";
import { bearerToken, verifyIdentityToken } from "@/lib/server/privy";
import { enforceRateLimit } from "@/lib/server/rate-limit";

const MAX_CHARS = 140;
const GAP_SECONDS = 3;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const HANDLE = /^[a-z0-9_]{1,15}$/;

const Body = z.object({
  slug: z.string().regex(SLUG_RE, "invalid slug").nullable().optional(),
  body: z.string().max(2000, "too long"),
  /** Which of the account's linked Solana wallets to post as (defaults to the first). */
  wallet: z.string().regex(BASE58, "invalid wallet").optional(),
});

/**
 * POST /api/live/chat  Authorization: Bearer <Privy identity token>, {slug: string | null, body, wallet?}
 * -> 201 {message}. Author = a Solana wallet linked to the token (+ its X handle when linked).
 * Body: links stripped, trimmed, 1..140 chars. 1 message / 3s per wallet (429 + Retry-After).
 */
export const POST = route("live/chat", async (req: NextRequest) => {
  const sb = liveDb();
  enforceRateLimit(`live-chat:${clientIp(req)}`, 40, 60_000);
  const token = bearerToken(req);
  if (!token) throw new HttpError(401, "sign in to chat");
  const input = validate(Body, await readJson(req, 4 * 1024));
  const who = await verifyIdentityToken(token);

  const wallet = input.wallet ? who.solanaWallets.find((w) => w === input.wallet) : who.solanaWallets[0];
  if (!wallet) throw new HttpError(403, input.wallet ? "wallet not linked to this account" : "link a Solana wallet to chat");
  const handle = who.twitter?.username && HANDLE.test(who.twitter.username) ? who.twitter.username : null;

  const body = cleanChatBody(input.body);
  if (!body) throw new HttpError(400, "empty message");
  if (charLength(body) > MAX_CHARS) throw new HttpError(400, `max ${MAX_CHARS} characters`);

  const { data, error } = await sb.rpc("post_chat_message", {
    p_slug: input.slug ?? null,
    p_wallet: wallet,
    p_handle: handle,
    p_body: body,
    p_gap_seconds: GAP_SECONDS,
  });
  if (error) {
    if (error.code === "23503") throw new HttpError(404, "battle not found");
    throw new Error(`post_chat_message failed: ${error.message}`);
  }
  const r = (data ?? {}) as { ok?: boolean; message?: Record<string, unknown>; retry_after?: number };
  if (!r.ok) {
    const wait = Math.max(1, Math.ceil(Number(r.retry_after) || GAP_SECONDS));
    throw new HttpError(429, "slow down", { "Retry-After": String(wait) });
  }
  const message = r.message ? normalizeMessage(r.message) : null;
  if (!message) throw new Error("post_chat_message returned no row");
  return Response.json({ message }, { status: 201, headers: NO_STORE });
});
