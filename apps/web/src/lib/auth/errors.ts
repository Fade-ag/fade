/** Privy errors → one short label for the sheet (no paragraphs, ever). */

export type AuthStep = "email" | "code" | "social";

export function authErrorLabel(err: unknown, step: AuthStep): string {
  const code = (err as { privyErrorCode?: string } | null)?.privyErrorCode ?? "";
  const msg = (err instanceof Error ? err.message : String(err ?? "")).toLowerCase();

  if (code === "too_many_requests" || msg.includes("too many")) return "SLOW DOWN";
  if (code === "disallowed_plus_email") return "TRY ANOTHER EMAIL";
  if (code === "allowlist_rejected") return "NOT ON THE LIST";
  // Method switched off in the Privy dashboard: retrying won't help.
  if (code === "disallowed_login_method" || msg.includes("not allowed")) return "OFF FOR NOW";
  if (code === "oauth_user_denied" || code === "exited_auth_flow") return "CANCELLED";
  // Wallet popups: EIP-1193 style 4001, or "User rejected the request."
  if ((err as { code?: unknown } | null)?.code === 4001 || /rejected|declined/.test(msg)) return "CANCELLED";
  if (step === "code" && (code === "invalid_credentials" || code === "invalid_data" || /invalid|incorrect|code/.test(msg))) {
    return "WRONG CODE";
  }
  if (step === "email" && (code === "invalid_data" || msg.includes("email"))) return "CHECK EMAIL";
  return "TRY AGAIN";
}

export function looksLikeEmail(v: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
}
