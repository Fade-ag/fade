/** Text hygiene for user chat and for every label the read shows. */

// Invisible / control / bidi-override characters.
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const BREAKS = /[\t\n\r\u2028\u2029]+/g;
// Scheme / www links, then bare domains with an optional path (pump.fun, t.me/x, x.com/a/b).
const URLS = /\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s)\]]+/gi;
const DOMAINS = /\b[a-z0-9](?:[a-z0-9-]{0,62})(?:\.[a-z0-9-]{1,63})*\.[a-z]{2,24}\b(?::\d{2,5})?(?:\/[^\s)\]]*)?/gi;

/** Characters as Postgres counts them (code points). */
export function charLength(s: string) {
  return [...s].length;
}

/** Chat body: links stripped, invisible characters removed, whitespace collapsed, trimmed. */
export function cleanChatBody(raw: string): string {
  return raw
    .normalize("NFC")
    .replace(BREAKS, " ")
    .replace(INVISIBLE, "")
    .replace(URLS, " ")
    .replace(DOMAINS, " ")
    .replace(/\[\s*\]|\(\s*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * One UI label: uppercase, label-safe characters only, at most `maxWords` words.
 * Returns null when nothing usable is left or it runs long (never truncated mid-thought).
 */
export function cleanLabel(raw: unknown, maxWords: number): string | null {
  if (typeof raw !== "string") return null;
  const words = raw
    .toUpperCase()
    .replace(/[^A-Z0-9%$+\-.,/<>@ ]/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^[.,]+|[.,]+$/g, ""))
    .filter(Boolean);
  if (!words.length || words.length > maxWords) return null;
  const out = words.join(" ");
  return out.length <= 36 ? out : null;
}

/** Up to 3 distinct tags of at most 3 words each. */
export function cleanTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const t of raw) {
    const tag = cleanLabel(t, 3);
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length === 3) break;
  }
  return out;
}
