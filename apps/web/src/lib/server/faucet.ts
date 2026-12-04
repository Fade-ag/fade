import { supabaseAdmin } from "@/lib/supabase/server";
import { describeError } from "./http";
import { hasSupabaseAdmin } from "./env";
import { HttpError } from "./errors";

export const FAUCET_WINDOW_SECS = 10 * 60;

const memory = new Map<string, number>(); // wallet -> claimed at (ms); used when Supabase is unavailable

export interface FaucetClaim {
  /** Frees the window again (call when the faucet transaction fails). */
  release(): Promise<void>;
}

function tooSoon(lastMs: number): never {
  const retry = Math.max(1, Math.ceil((lastMs + FAUCET_WINDOW_SECS * 1000 - Date.now()) / 1000));
  throw new HttpError(429, "one claim per wallet every 10 min", { "Retry-After": String(retry) });
}

function claimInMemory(wallet: string): FaucetClaim {
  const now = Date.now();
  for (const [w, t] of memory) if (now - t >= FAUCET_WINDOW_SECS * 1000) memory.delete(w);
  const last = memory.get(wallet);
  if (last !== undefined) tooSoon(last);
  memory.set(wallet, now);
  return { release: async () => void memory.delete(wallet) };
}

/** Atomically takes the wallet's 10-minute faucet slot (Postgres `try_faucet_claim`, in-memory fallback). 429 when taken. */
export async function claimFaucetWindow(wallet: string): Promise<FaucetClaim> {
  if (!hasSupabaseAdmin()) return claimInMemory(wallet);
  const sb = supabaseAdmin();
  const { data, error } = await sb.rpc("try_faucet_claim", { p_wallet: wallet, p_window_seconds: FAUCET_WINDOW_SECS });
  if (error) {
    console.warn(`[faucet] try_faucet_claim failed, using memory window: ${describeError(error.message)}`);
    return claimInMemory(wallet);
  }
  if (data === null || data === undefined) {
    const { data: last } = await sb
      .from("faucet_claims")
      .select("created_at")
      .eq("wallet", wallet)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    tooSoon(last?.created_at ? Date.parse(last.created_at as string) : Date.now());
  }
  const id = data as number;
  return {
    release: async () => {
      const { error: delErr } = await sb.from("faucet_claims").delete().eq("id", id);
      if (delErr) console.warn(`[faucet] release failed: ${describeError(delErr.message)}`);
    },
  };
}
