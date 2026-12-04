import { z } from "zod";
import type { BattleRow } from "@/lib/types";
import { clientIp, describeError, HttpError, NO_STORE, parseBody, route } from "@/lib/server/http";
import { bearerToken, verifyIdentityToken } from "@/lib/server/privy";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { adminDb, dbError, syncBattle } from "@/lib/server/sync";
import { normalizeHandle, parseTweetId, resolveTweet } from "@/lib/server/x";

const META_WINDOW_MS = 15 * 60_000;

const Body = z.object({
  slug: z.string().regex(/^[A-Za-z0-9]{4,16}$/, "4-16 letters or digits"),
  tweetUrl: z.string().trim().max(300).optional(),
  handle: z.string().trim().max(32).optional(),
  callText: z.string().trim().max(280).optional(),
});

/**
 * POST /api/battles/meta {slug, tweetUrl} | {slug, handle, callText} -> {battle}
 * `Authorization: Bearer <Privy identity token>`; only the battle's creator, once, within 15 min of creation.
 */
export const POST = route("battles/meta", async (req: Request) => {
  const token = bearerToken(req);
  if (!token) throw new HttpError(401, "sign in required");
  const body = await parseBody(req, Body, 4096);
  enforceRateLimit(`meta:ip:${clientIp(req)}`, 30, 10 * 60_000);
  if (!body.tweetUrl && !(body.handle && body.callText)) throw new HttpError(400, "send tweetUrl, or handle + callText");

  const id = await verifyIdentityToken(token);
  enforceRateLimit(`meta:user:${id.userId}`, 20, 10 * 60_000);

  const db = adminDb();
  const found = await db.from("battles").select("*").eq("slug", body.slug).maybeSingle();
  if (found.error) throw dbError("read battle", found.error);
  // Created a moment ago and not synced yet: read it from the chain.
  const battle = (found.data as BattleRow | null) ?? (await syncBattle(body.slug));

  if (!id.solanaWallets.includes(battle.creator)) throw new HttpError(403, "only the battle's creator can set its call");
  if (battle.kol_handle || battle.call_text) throw new HttpError(409, "call already set");
  const cutoff = Date.parse(battle.created_at) + META_WINDOW_MS;
  if (Date.now() > cutoff) throw new HttpError(403, "the call can only be set within 15 min of creation");

  let meta: Partial<BattleRow>;
  if (body.tweetUrl) {
    const tweetId = parseTweetId(body.tweetUrl);
    if (!tweetId) throw new HttpError(400, "tweetUrl: not an X post link");
    const t = await resolveTweet(tweetId);
    meta = {
      kol_handle: t.handle,
      kol_name: t.name,
      kol_avatar_url: t.avatarUrl,
      kol_verified: true,
      tweet_id: t.tweetId,
      tweet_url: `https://x.com/${t.handle}/status/${t.tweetId}`,
      call_text: t.text.slice(0, 500),
    };
  } else {
    const handle = normalizeHandle(body.handle!);
    if (!handle) throw new HttpError(400, "handle: 1-15 letters, digits or _");
    const kol = await db.from("kols").select("name, avatar_url").eq("handle", handle).maybeSingle();
    meta = {
      kol_handle: handle,
      kol_name: (kol.data?.name as string | null | undefined) ?? null,
      kol_avatar_url: (kol.data?.avatar_url as string | null | undefined) ?? null,
      kol_verified: false,
      call_text: body.callText!,
    };
  }

  // Conditional update: a concurrent call (or a late one) matches no row.
  const { data, error } = await db
    .from("battles")
    .update(meta)
    .eq("slug", battle.slug)
    .is("kol_handle", null)
    .is("call_text", null)
    .gte("created_at", new Date(Date.now() - META_WINDOW_MS).toISOString())
    .select("*")
    .maybeSingle();
  if (error) throw dbError("set meta", error);
  if (!data) throw new HttpError(409, "call already set");

  if (meta.kol_verified) {
    const { error: kolErr } = await db
      .from("kols")
      .upsert({ handle: meta.kol_handle, name: meta.kol_name, avatar_url: meta.kol_avatar_url }, { onConflict: "handle" });
    if (kolErr) console.warn(`[api/battles/meta] kols upsert: ${describeError(kolErr.message)}`);
  }
  return Response.json({ battle: data }, { headers: NO_STORE });
});
