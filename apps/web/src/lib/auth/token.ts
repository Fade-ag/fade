/**
 * Fresh Privy identity token for authed calls (chat posts, /api/battles/meta, /api/kol/verify).
 *
 *   const token = await getFreshIdentityToken();
 *   if (!token) return openLogin();
 *   fetch(url, { headers: { authorization: `Bearer ${token}` } });
 *
 * No Privy import here, so any client component can use it. The Privy side is wired in by
 * useIdentityTokenSync() inside <PrivyProvider> (PrivyBridge). Until then, or when signed
 * out, it resolves to null.
 */

type Refresh = () => Promise<string | null>;

let current: string | null = null;
let authenticated = false;
let refresh: Refresh | null = null;
let inflight: Promise<string | null> | null = null;

/** Seconds until the JWT's exp (negative = expired, -Infinity = unreadable). */
export function tokenTtl(token: string): number {
  try {
    const part = token.split(".")[1];
    if (!part) return -Infinity;
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    const exp = (JSON.parse(json) as { exp?: unknown }).exp;
    return typeof exp === "number" ? exp - Date.now() / 1000 : -Infinity;
  } catch {
    return -Infinity;
  }
}

/** Called from inside <PrivyProvider> whenever the token or auth state changes. */
export function connectIdentityTokens(state: { token: string | null; authenticated: boolean; refresh: Refresh }) {
  current = state.token;
  authenticated = state.authenticated;
  refresh = state.refresh;
}

export function disconnectIdentityTokens() {
  current = null;
  authenticated = false;
  refresh = null;
}

/**
 * The current identity token if it has more than `minTtlSec` left; otherwise refresh the
 * Privy session (getAccessToken) and return the new one. Concurrent callers share one refresh.
 * null = signed out (or identity tokens are off for the Privy app).
 */
export async function getFreshIdentityToken(minTtlSec = 60): Promise<string | null> {
  if (current && tokenTtl(current) > minTtlSec) return current;
  if (!authenticated || !refresh) return null;
  inflight ??= refresh().finally(() => {
    inflight = null;
  });
  const next = await inflight.catch(() => null);
  if (next) current = next;
  return next && tokenTtl(next) > 0 ? next : null;
}
