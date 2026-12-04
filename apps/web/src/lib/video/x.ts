/**
 * X's official embed: widgets.js, loaded once at runtime from X's own URL, only when a post
 * is about to show. No copies of posts, no third-party actions attached to them.
 * docs/qa/youtube-embeds.md has the rules and the test.
 */

const WIDGETS_SRC = "https://platform.twitter.com/widgets.js";

export interface TweetOptions {
  theme?: "dark" | "light";
  dnt?: boolean;
  conversation?: "none" | "all";
  align?: "left" | "center" | "right";
  cards?: "hidden" | "visible";
  width?: number;
}

interface Twttr {
  ready?: (cb: (t: Twttr) => void) => void;
  widgets: {
    /** Resolves the rendered element, or undefined when the post is gone or protected. */
    createTweet: (id: string, el: HTMLElement, opts?: TweetOptions) => Promise<HTMLElement | undefined>;
  };
}

let pending: Promise<Twttr> | null = null;

function current(): Twttr | null {
  const t = (window as unknown as { twttr?: Twttr }).twttr;
  return t && typeof t.widgets?.createTweet === "function" ? t : null;
}

/** widgets.js, once per page. Rejects (and allows a retry later) when it can't load. */
export function loadWidgets(): Promise<Twttr> {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  const ready = current();
  if (ready) return Promise.resolve(ready);
  if (pending) return pending;
  pending = new Promise<Twttr>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = WIDGETS_SRC;
    s.async = true;
    s.charset = "utf-8";
    s.onload = () => {
      const t = (window as unknown as { twttr?: Twttr }).twttr;
      if (t?.ready) t.ready((tw) => resolve(tw));
      else if (current()) resolve(current()!);
      else reject(new Error("widgets.js loaded without twttr"));
    };
    s.onerror = () => {
      pending = null;
      s.remove();
      reject(new Error("widgets.js failed to load"));
    };
    document.head.appendChild(s);
  }).catch((e: unknown) => {
    pending = null;
    throw e;
  });
  return pending;
}

/** Post id from an x.com / twitter.com status URL (or a bare id), else null. */
export function tweetIdOf(urlOrId: string | null | undefined): string | null {
  const s = (urlOrId ?? "").trim();
  if (/^\d{1,25}$/.test(s)) return s;
  const m = /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:[^/?#]+|i(?:\/web)?)\/status(?:es)?\/(\d{1,25})(?:[/?#]|$)/i.exec(s);
  return m ? m[1]! : null;
}

/** Canonical link for OPEN ON X. */
export function tweetHref(id: string, url?: string | null): string {
  return url && /^https:\/\/(?:www\.)?(?:x|twitter)\.com\//i.test(url) ? url : `https://x.com/i/status/${id}`;
}
