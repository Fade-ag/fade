/**
 * Headless OAuth (X, Google) leaves the page and comes back with privy_oauth_* params.
 * We mark the tab before leaving so the return leg reopens our sheet in its connecting
 * state, and only for flows our sheet started (Privy-UI flows like LINK X handle themselves).
 */

export type OAuthPick = "twitter" | "google";

const KEY = "fade:auth:oauth";
/** A mark older than this is an abandoned redirect, not our return leg. */
const MARK_TTL_MS = 15 * 60_000;

export function markOAuthStart(provider: OAuthPick) {
  try {
    window.sessionStorage.setItem(KEY, `${provider}:${Date.now()}`);
  } catch {
    // storage blocked: the return leg still completes, just without our connecting state
  }
}

export function clearOAuthMark() {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

/** On load: the provider if this page is the return leg of an OAuth login our sheet started. */
export function readOAuthReturn(): OAuthPick | null {
  if (typeof window === "undefined") return null;
  const q = new URLSearchParams(window.location.search);
  if (!q.get("privy_oauth_code") || !q.get("privy_oauth_state")) return null;
  let mark: string | null = null;
  try {
    mark = window.sessionStorage.getItem(KEY);
  } catch {
    mark = null;
  }
  const [picked, at] = (mark ?? "").split(":");
  if (!picked || !(Date.now() - Number(at) < MARK_TTL_MS)) return null;
  const provider = q.get("privy_oauth_provider") ?? picked;
  return provider === "google" ? "google" : "twitter";
}

export const PROVIDER_LABEL: Record<OAuthPick, string> = { twitter: "X", google: "GOOGLE" };
