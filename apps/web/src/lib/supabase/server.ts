import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** Server-only Supabase clients. Never import from a "use client" file. */

let admin: SupabaseClient | null = null;
let anon: SupabaseClient | null = null;

/** Service-role client (bypasses RLS). For API routes that write. */
export function supabaseAdmin(): SupabaseClient {
  if (typeof window !== "undefined") throw new Error("supabaseAdmin is server-only");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase env missing (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)");
  admin ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return admin;
}

/** Anon client for server-side reads in pages (respects RLS). Null when env is missing. */
export function supabaseServerRead(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  anon ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return anon;
}
