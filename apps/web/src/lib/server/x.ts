import { getTweet, type Tweet } from "react-tweet/api";
import { HttpError } from "./errors";

const X_HOSTS = new Set(["x.com", "twitter.com", "mobile.x.com", "mobile.twitter.com", "www.x.com", "www.twitter.com"]);

/** Tweet id from an x.com / twitter.com `/status/<id>` URL (or a bare numeric id), else null. */
export function parseTweetId(input: string): string | null {
  const s = input.trim();
  if (/^\d{1,25}$/.test(s)) return s;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (!X_HOSTS.has(url.hostname.toLowerCase())) return null;
  // /<handle>/status/<id>, /i/web/status/<id>, /i/status/<id> (+ /photo/1, query, hash)
  const parts = url.pathname.split("/").filter(Boolean);
  const i = parts.findIndex((p) => p === "status" || p === "statuses");
  const id = i >= 0 ? parts[i + 1] : undefined;
  return id && /^\d{1,25}$/.test(id) ? id : null;
}

/** X handle normalised for storage: lowercase, no @. Null if not a valid handle. */
export function normalizeHandle(input: string): string | null {
  const h = input.trim().replace(/^@/, "").toLowerCase();
  return /^[a-z0-9_]{1,15}$/.test(h) ? h : null;
}

/** pbs.twimg.com/.../x_normal.jpg -> x_400x400.jpg */
export function avatar400(url: string): string {
  return url.replace(/_(normal|bigger|mini|200x200)(\.[a-z]+)$/i, "_400x400$2");
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'" };

/** Visible text: no leading reply mentions, media links dropped, t.co -> display urls, entities decoded. */
function displayText(t: Tweet): string {
  let text = t.text;
  if ((t.display_text_range?.[0] ?? 0) > 0) text = text.replace(/^(?:@\w{1,15}\s+)+/, "");
  for (const m of t.entities?.media ?? []) if (m.url) text = text.split(m.url).join("");
  for (const u of t.entities?.urls ?? []) if (u.url) text = text.split(u.url).join(u.display_url || u.expanded_url || "");
  return text.replace(/&(amp|lt|gt|quot|#39|apos);/g, (m) => ENTITIES[m] ?? m).trim();
}

export interface ResolvedTweet {
  tweetId: string;
  handle: string;
  name: string;
  avatarUrl: string;
  text: string;
  createdAt: string;
}

/** Public syndication lookup (no X API key). 404 when missing/private, 502 when X fails. */
export async function resolveTweet(tweetId: string): Promise<ResolvedTweet> {
  let t: Tweet | undefined;
  try {
    t = await getTweet(tweetId, { signal: AbortSignal.timeout(6_000), cache: "no-store" });
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 404) throw new HttpError(404, "post not found");
    throw new HttpError(502, "x lookup failed");
  }
  if (!t?.user) throw new HttpError(404, "post not found");
  const handle = normalizeHandle(t.user.screen_name);
  if (!handle) throw new HttpError(502, "x lookup failed");
  return {
    tweetId: t.id_str,
    handle,
    name: t.user.name,
    avatarUrl: avatar400(t.user.profile_image_url_https),
    text: displayText(t),
    createdAt: new Date(t.created_at).toISOString(),
  };
}
