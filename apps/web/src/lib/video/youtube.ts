/**
 * The YouTube IFrame Player API, loaded once at runtime from YouTube's own URL, only when a
 * player is about to mount. Documented surface only (docs/qa/youtube-embeds.md).
 */

const API_SRC = "https://www.youtube.com/iframe_api";

/** YT.PlayerState */
export const YTState = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } as const;

export interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  getPlayerState(): number;
  destroy(): void;
}

interface YTEvent<T = unknown> {
  target: YTPlayer;
  data: T;
}

export interface YTPlayerOptions {
  videoId?: string;
  host?: string;
  width?: number | string;
  height?: number | string;
  playerVars?: Record<string, string | number>;
  events?: {
    onReady?: (e: YTEvent) => void;
    onStateChange?: (e: YTEvent<number>) => void;
    /** 2 bad parameter, 5 HTML5 player, 100 not found / private, 101 + 150 embedding off, 153 no referer. */
    onError?: (e: YTEvent<number>) => void;
    onAutoplayBlocked?: (e: YTEvent) => void;
  };
}

export interface YTNamespace {
  Player: new (el: HTMLElement, opts: YTPlayerOptions) => YTPlayer;
}

type Win = Window & { YT?: Partial<YTNamespace>; onYouTubeIframeAPIReady?: () => void };

let pending: Promise<YTNamespace> | null = null;

export function loadYouTubeApi(): Promise<YTNamespace> {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  const w = window as Win;
  if (typeof w.YT?.Player === "function") return Promise.resolve(w.YT as YTNamespace);
  if (pending) return pending;
  pending = new Promise<YTNamespace>((resolve, reject) => {
    const prev = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => {
      prev?.();
      if (typeof w.YT?.Player === "function") resolve(w.YT as YTNamespace);
      else reject(new Error("iframe_api ready without YT.Player"));
    };
    const s = document.createElement("script");
    s.src = API_SRC;
    s.async = true;
    s.onerror = () => {
      s.remove();
      reject(new Error("iframe_api failed to load"));
    };
    document.head.appendChild(s);
  }).catch((e: unknown) => {
    pending = null;
    throw e;
  });
  return pending;
}
