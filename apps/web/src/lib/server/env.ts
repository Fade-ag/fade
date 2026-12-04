import { HttpError } from "./errors";

/** Server env vars the API layer reads. Values are never logged or returned. */
export type ServerEnvName =
  | "NEXT_PUBLIC_SITE_URL"
  | "NEXT_PUBLIC_SOLANA_CLUSTER"
  | "NEXT_PUBLIC_FADE_PROGRAM_ID"
  | "NEXT_PUBLIC_USDC_MINT"
  | "NEXT_PUBLIC_PRIVY_APP_ID"
  | "NEXT_PUBLIC_SUPABASE_URL"
  | "NEXT_PUBLIC_SUPABASE_ANON_KEY"
  | "SUPABASE_SERVICE_ROLE_KEY"
  | "HELIUS_API_KEY"
  | "SOLANA_RPC_URL"
  | "PYTH_API_KEY"
  | "PYTH_HERMES_URL"
  | "KEEPER_SECRET_KEY"
  | "FAUCET_SECRET_KEY"
  | "ADMIN_SECRET_KEY"
  | "CRON_SECRET"
  | "ANTHROPIC_API_KEY"
  | "AI_READ_DAILY_CAP"
  | "SNAPTRADE_CLIENT_ID"
  | "SNAPTRADE_CONSUMER_KEY"
  | "BROKERAGE_ENC_KEY"
  | "NEXT_PUBLIC_KALSHI_REF";

/** Trimmed value, or undefined when unset/blank. Read at call time (lazy), never at import. */
export function env(name: ServerEnvName): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

/** Value or a clean 503 naming the missing variable (the name only, never a value). */
export function requireEnv(name: ServerEnvName): string {
  const v = env(name);
  if (!v) throw new HttpError(503, `${name} is not configured`);
  return v;
}

export function hasSupabaseAdmin(): boolean {
  return Boolean(env("NEXT_PUBLIC_SUPABASE_URL") && env("SUPABASE_SERVICE_ROLE_KEY"));
}

export function isDevnet(): boolean {
  return env("NEXT_PUBLIC_SOLANA_CLUSTER") === "devnet";
}

const SECRET_NAMES: ServerEnvName[] = [
  "SUPABASE_SERVICE_ROLE_KEY",
  "HELIUS_API_KEY",
  "PYTH_API_KEY",
  "KEEPER_SECRET_KEY",
  "FAUCET_SECRET_KEY",
  "ADMIN_SECRET_KEY",
  "CRON_SECRET",
  "SOLANA_RPC_URL",
  "ANTHROPIC_API_KEY",
  "SNAPTRADE_CLIENT_ID",
  "SNAPTRADE_CONSUMER_KEY",
  "BROKERAGE_ENC_KEY",
];

/** Scrubs secret values and api-key query params out of any text before it is logged or returned. */
export function redact(text: string): string {
  let out = text;
  for (const name of SECRET_NAMES) {
    const v = env(name);
    if (v && v.length >= 8) out = out.split(v).join(`[${name}]`);
  }
  return out
    .replace(/([?&](?:api-key|api_key|apikey|key|token|access_token)=)[^&\s"']+/gi, "$1***")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, "$1***");
}
