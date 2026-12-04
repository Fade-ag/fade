/** Links in and out of the reels feed. Pure: safe on the server, the client and in scripts. */

/** Uppercase A–Z/0–9 tag (NVDA, FED, BTC…), or null when it isn't one. */
export function normalizeTag(raw: string | null | undefined): string | null {
  const t = (raw ?? "").trim().replace(/^[#$]/, "").toUpperCase();
  return /^[A-Z0-9]{2,12}$/.test(t) ? t : null;
}

/** A Kalshi market ticker: KXFEDDECISION-26DEC-H25, KXBTCD-26DEC0417-T48999.99. */
export const TICKER_RE = /^[A-Z0-9][A-Z0-9._-]{1,99}$/;

/** LIVE feed, optionally narrowed to one tag: battles on that asset + reels tagged with it. */
export function liveHref(tag?: string | null): string {
  const t = normalizeTag(tag);
  return t ? `/app?tag=${t}` : "/app";
}

/**
 * Kalshi event page. Verified 2026-12-03: kalshi.com/markets/{series}/{event} (lowercase)
 * redirects to the canonical /markets/{series}/{slug}/{event} page and keeps the query
 * string; kalshi.com/markets/{event} alone is a 404.
 */
export function kalshiMarketUrl(seriesTicker: string, eventTicker: string): string {
  return `https://kalshi.com/markets/${encodeURIComponent(seriesTicker.toLowerCase())}/${encodeURIComponent(eventTicker.toLowerCase())}`;
}

/** The stored kalshi_url plus ?ref= when NEXT_PUBLIC_KALSHI_REF is set (and only then). */
export function kalshiTradeHref(url: string, ref: string | undefined = process.env.NEXT_PUBLIC_KALSHI_REF): string {
  const r = ref?.trim();
  if (!r) return url;
  try {
    const u = new URL(url);
    u.searchParams.set("ref", r);
    return u.toString();
  } catch {
    return url;
  }
}
