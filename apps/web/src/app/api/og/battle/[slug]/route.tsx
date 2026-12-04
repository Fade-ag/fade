import type { ReactElement } from "react";
import { ImageResponse } from "next/og";
import { connection } from "next/server";
import { supabaseServerRead } from "@/lib/supabase/server";
import type { BattleRow } from "@/lib/types";
import { describeError, route } from "@/lib/server/http";
import { avatarDataUri, BattleCard, loadOgFonts, NotFoundCard, OG_SIZE } from "@/lib/server/og";

const SLUG_RE = /^[A-Za-z0-9]{4,16}$/;

const CACHE = {
  open: "public, max-age=30, s-maxage=30, stale-while-revalidate=60",
  final: "public, max-age=3600, s-maxage=2592000, stale-while-revalidate=86400",
  missing: "public, max-age=0, s-maxage=30",
  unconfigured: "no-store",
};

async function findBattle(slug: string): Promise<{ battle: BattleRow | null; configured: boolean }> {
  const sb = supabaseServerRead();
  if (!sb || !SLUG_RE.test(slug)) return { battle: null, configured: Boolean(sb) };
  const { data, error } = await sb.from("battles").select("*").eq("slug", slug).maybeSingle();
  if (error) console.warn(`[api/og] battle lookup failed: ${describeError(error.message)}`);
  return { battle: (data as BattleRow | null) ?? null, configured: true };
}

/** Renders fully before responding, so a satori error becomes a clean 500 instead of a cut stream. */
async function png(element: ReactElement, status: number, cacheControl: string): Promise<Response> {
  const fonts = await loadOgFonts();
  const body = await new ImageResponse(element, { ...OG_SIZE, fonts }).arrayBuffer();
  return new Response(body, { status, headers: { "Content-Type": "image/png", "Cache-Control": cacheControl } });
}

/** GET /api/og/battle/[slug] -> 1200x630 PNG: live odds, or the PRINTED / GOT REKT / VOID stamp once final. */
export const GET = route("og/battle", async (_req: Request, ctx: { params: Promise<{ slug: string }> }) => {
  await connection();
  const { slug } = await ctx.params;
  const { battle, configured } = await findBattle(slug);
  if (!battle) return png(<NotFoundCard slug={slug} />, 404, configured ? CACHE.missing : CACHE.unconfigured);

  const avatar = await avatarDataUri(battle.kol_avatar_url);
  return png(<BattleCard b={battle} avatar={avatar} nowMs={Date.now()} />, 200, battle.status === "open" ? CACHE.open : CACHE.final);
});
