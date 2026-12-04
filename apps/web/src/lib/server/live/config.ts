import { env, hasSupabaseAdmin } from "@/lib/server/env";
import { HttpError } from "@/lib/server/errors";
import { supabaseAdmin } from "@/lib/supabase/server";

/** Live-layer server config. Read lazily at call time; values are never logged or returned. */

/** Claude writes the read when ANTHROPIC_API_KEY is set and the daily cap is above 0. */
export function aiEnabled(): boolean {
  return Boolean(env("ANTHROPIC_API_KEY")) && aiDailyCap() > 0;
}

/** Max Claude calls per UTC day across all battles (AI_READ_DAILY_CAP, default 200). */
export function aiDailyCap(): number {
  const raw = env("AI_READ_DAILY_CAP");
  const n = raw ? Number(raw) : 200;
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 200;
}

/** Service-role client, or a clean 503 when Supabase isn't configured. */
export function liveDb() {
  if (!hasSupabaseAdmin()) throw new HttpError(503, "live layer offline");
  return supabaseAdmin();
}

export const SLUG_RE = /^[A-Za-z0-9]{4,16}$/;
