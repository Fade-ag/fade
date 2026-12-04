/**
 * Server-side reads of YouTube's public endpoints, one request each: a channel's Shorts
 * playlist feed (Atom) and oEmbed (embeddable or not). No scraping, no API key, no video bytes.
 */

import { isAllowedChannel, shortsFeedUrl, VIDEO_ID_RE, type VideoChannel } from "./channels";
import type { VideoKind } from "./types";

export interface FeedEntry {
  videoId: string;
  channelId: string;
  channelTitle: string;
  title: string;
  /** Up to the channel's boilerplate (links, sign-offs, sponsor lines). */
  lead: string;
  publishedAt: string;
  kind: VideoKind;
  thumbUrl: string;
}

const FEED_TIMEOUT_MS = 8_000;
const OEMBED_TIMEOUT_MS = 6_000;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function textOf(xml: string, name: string): string | null {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? decodeXml(m[1]!).trim() : null;
}

function attrOf(xml: string, el: string, attr: string): string | null {
  const m = new RegExp(`<${el}\\b[^>]*\\s${attr}="([^"]*)"`).exec(xml);
  return m ? decodeXml(m[1]!) : null;
}

/** Description up to the first separator line ("--------", "========", "-"), first two paragraphs. */
export function leadOf(description: string): string {
  const lines = description.replace(/\r/g, "").split("\n");
  const cut = lines.findIndex((l) => /^\s*[-=_]{1,}(\s.*)?$/.test(l) || /^\s*(=){3,}/.test(l));
  const body = (cut >= 0 ? lines.slice(0, cut) : lines).join("\n");
  return body
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(" ")
    .slice(0, 600);
}

/** "#shorts", "#bitcoin" etc. out of a title (the words stay for tagging only when they're words). */
export function cleanTitle(title: string): string {
  return title
    .replace(/(^|\s)#shorts?\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseFeed(xml: string, channel: VideoChannel): FeedEntry[] {
  const out: FeedEntry[] = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1]!;
    const videoId = textOf(e, "yt:videoId");
    const channelId = textOf(e, "yt:channelId");
    const title = textOf(e, "title");
    const published = textOf(e, "published");
    if (!videoId || !VIDEO_ID_RE.test(videoId) || !title || !published) continue;
    // Only the allowlisted channel's own uploads.
    if (channelId !== channel.id || !isAllowedChannel(channelId)) continue;
    const t = Date.parse(published);
    if (!Number.isFinite(t)) continue;
    const link = attrOf(e, "link", "href") ?? "";
    const kind: VideoKind = /\/shorts\//.test(link) ? "short" : "clip";
    out.push({
      videoId,
      channelId,
      channelTitle: textOf(e, "name") || channel.title,
      title: cleanTitle(title).slice(0, 200),
      lead: leadOf(textOf(e, "media:description") ?? ""),
      publishedAt: new Date(t).toISOString(),
      kind,
      // The feed lists i2.ytimg.com; same image on YouTube's main thumbnail host.
      thumbUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    });
  }
  return out;
}

/** The channel's newest Shorts (YouTube lists 15). Throws on a network/HTTP failure. */
export async function fetchShorts(channel: VideoChannel): Promise<FeedEntry[]> {
  const res = await fetch(shortsFeedUrl(channel.id), {
    cache: "no-store",
    signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
    headers: { accept: "application/atom+xml, application/xml;q=0.9" },
  });
  if (!res.ok) throw new Error(`feed ${channel.title}: HTTP ${res.status}`);
  return parseFeed(await res.text(), channel);
}

export type EmbedCheck = "ok" | "blocked" | "unknown";

/**
 * oEmbed: 200 = the owner allows embedding (plus the video's title); 401/403/404 = embedding
 * off, private or gone; anything else (429, 5xx, timeout) = unknown, try again later.
 */
export async function oembed(videoId: string, kind: VideoKind): Promise<{ check: EmbedCheck; title: string | null }> {
  const page = kind === "short" ? `https://www.youtube.com/shorts/${videoId}` : `https://www.youtube.com/watch?v=${videoId}`;
  try {
    const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(page)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(OEMBED_TIMEOUT_MS),
    });
    if (res.ok) {
      const body = (await res.json().catch(() => null)) as { html?: unknown; title?: unknown } | null;
      const ok = typeof body?.html === "string" && body.html.includes("<iframe");
      return { check: ok ? "ok" : "unknown", title: ok && typeof body?.title === "string" ? body.title.slice(0, 200) : null };
    }
    return { check: res.status === 401 || res.status === 403 || res.status === 404 ? "blocked" : "unknown", title: null };
  } catch {
    return { check: "unknown", title: null };
  }
}

export async function checkEmbeddable(videoId: string, kind: VideoKind): Promise<EmbedCheck> {
  return (await oembed(videoId, kind)).check;
}
