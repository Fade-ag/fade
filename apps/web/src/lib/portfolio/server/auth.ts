import type { SupabaseClient } from "@supabase/supabase-js";
import { hasSupabaseAdmin } from "@/lib/server/env";
import { describeError, HttpError } from "@/lib/server/http";
import { bearerToken, verifyIdentityToken, type PrivyIdentity } from "@/lib/server/privy";
import { supabaseAdmin } from "@/lib/supabase/server";

/** Privy identity from `Authorization: Bearer <identity token>` (401 without one). */
export async function requireUser(req: Request): Promise<PrivyIdentity> {
  const token = bearerToken(req);
  if (!token) throw new HttpError(401, "sign in required");
  return verifyIdentityToken(token);
}

/** Service-role client for the portfolio tables (RLS has no anon policies). 503 without env. */
export function portfolioDb(): SupabaseClient {
  if (!hasSupabaseAdmin()) throw new HttpError(503, "database is not configured");
  return supabaseAdmin();
}

/** Logs a database error (scrubbed) and answers a generic 502. */
export function dbFailed(what: string, error: { message: string; code?: string }): HttpError {
  console.error(`[portfolio] ${what}: ${describeError(`${error.code ?? ""} ${error.message}`)}`);
  return new HttpError(502, "database error");
}

/** PostgREST "relation does not exist" (a table another agent has not migrated yet). */
export function isMissingTable(error: { code?: string } | null | undefined): boolean {
  return error?.code === "PGRST205" || error?.code === "42P01";
}
