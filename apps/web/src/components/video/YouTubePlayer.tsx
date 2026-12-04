"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { IconExternal } from "@/components/app/Icons";
import { useCreateSheet } from "@/components/create/CreateContext";
import { useLoginOpen } from "@/lib/auth/store";
import { cn } from "@/lib/cn";
import { play } from "@/lib/hooks/sound";
import { useKalshiSheetRequest } from "@/lib/reels/sheet";
import { YT_HOST } from "@/lib/video/channels";
import { armVideoSound, disarmVideoSound, isVideoSoundWanted, reportVideoSound, useVideoSound } from "@/lib/video/sound";
import { loadYouTubeApi, YTState, type YTPlayer } from "@/lib/video/youtube";

/**
 * YouTube's official player through the IFrame API (docs/qa/youtube-embeds.md):
 * - mounts only while `active` (one player on screen); `near` shows the same video's own
 *   thumbnail as a poster, behind where the player goes;
 * - starts muted (player.mute() in onReady), controls=0 (no YouTube pause/skip layer on the host
 *   or captions), playsinline, rel=0, on the host that passed the test;
 * - sound has one switch, the header's (toggleAppSound in lib/video/sound), which reaches the
 *   player on screen through its SoundLink;
 * - leaving pauses + mutes at once, unmounts after the swipe settles; a hidden tab or one of
 *   our sheets over it (Kalshi, create, sign-in) pauses it;
 * - an embed error shows the poster with WATCH ON YOUTUBE and tells the parent (next source);
 * - the player itself gets no touch handlers. The caller sizes the box; a Short reel floats its
 *   header, dock and a bare swipe layer over it (VideoReel, full-bleed by design).
 */

// ---------------------------------------------------------------- sound link (player <-> header switch)

interface SoundState {
  /** A player is up and answering. */
  ready: boolean;
  muted: boolean;
}

export interface SoundLink {
  get(): SoundState;
  /** The header switch's tap, run inside that tap. */
  toggle(): void;
  /** Player side. */
  bind(p: YTPlayer | null): void;
  set(next: Partial<SoundState>): void;
}

const UNMUTE_CHECK_MS = 1_000;

function createSoundLink(): SoundLink {
  let state: SoundState = { ready: false, muted: true };
  let player: YTPlayer | null = null;
  const link: SoundLink = {
    get: () => state,
    set(next) {
      const merged = { ...state, ...next };
      if (merged.ready === state.ready && merged.muted === state.muted) return;
      state = merged;
      reportVideoSound(link, state);
    },
    bind(p) {
      player = p;
      if (!p) link.set({ ready: false, muted: true });
    },
    toggle() {
      const p = player;
      if (!p || !state.ready) {
        if (state.muted) armVideoSound();
        else disarmVideoSound();
        return;
      }
      if (p.isMuted()) {
        armVideoSound();
        p.unMute();
        link.set({ muted: false });
        unmuteOrFallBack(p, link);
      } else {
        disarmVideoSound();
        p.mute();
        link.set({ muted: true });
      }
    },
  };
  return link;
}

/**
 * Some browsers (iOS Safari) stop a cross-origin video that is unmuted without a tap inside
 * it. If playback stalls after unMute(), go back to muted playback; YouTube's own volume
 * control still works inside the player.
 */
function unmuteOrFallBack(p: YTPlayer, link: SoundLink) {
  window.setTimeout(() => {
    try {
      const s = p.getPlayerState();
      if (s === YTState.PLAYING || s === YTState.BUFFERING) return;
      p.mute();
      p.playVideo();
      link.set({ muted: true });
    } catch {
      // player gone
    }
  }, UNMUTE_CHECK_MS);
}

export function useSoundLink(): SoundLink {
  return useMemo(() => createSoundLink(), []);
}

// ---------------------------------------------------------------- poster

/**
 * The video's own thumbnail, unaltered (object-contain on black); falls through `urls` on 404.
 * Only the active reel and its neighbours render one, so it loads eagerly: ready before the swipe lands.
 */
export function Poster({ urls, className }: { urls: readonly string[]; className?: string }) {
  const [state, setState] = useState<{ key: string; i: number }>({ key: urls.join("|"), i: 0 });
  const key = urls.join("|");
  const i = state.key === key ? state.i : 0;
  const src = urls[i];
  if (!src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- YouTube's own thumbnail, served by YouTube, never re-encoded
    <img
      src={src}
      alt=""
      draggable={false}
      decoding="async"
      onError={() => setState({ key, i: i + 1 })}
      className={cn("absolute inset-0 h-full w-full object-contain select-none", className)}
    />
  );
}

// ---------------------------------------------------------------- covered

/** One of our sheets is over the screen (Kalshi, create battle, sign-in): the player pauses under it. */
function useCovered(): boolean {
  const kalshi = useKalshiSheetRequest();
  const { isOpen: creating } = useCreateSheet();
  const login = useLoginOpen();
  return !!kalshi || creating || login;
}

// ---------------------------------------------------------------- player

export type PlayerKind = "short" | "clip" | "live";

export function YouTubePlayer({
  videoId,
  channelId = null,
  kind,
  title,
  posters,
  watchHref,
  active,
  near,
  sound,
  host = YT_HOST,
  onFail,
  className,
}: {
  /** null with `channelId` = the channel's current live stream. */
  videoId: string | null;
  channelId?: string | null;
  kind: PlayerKind;
  title: string;
  posters: readonly string[];
  watchHref: string;
  active: boolean;
  near: boolean;
  sound: SoundLink;
  host?: string;
  /** This source can't play here (embed error code, or null when the API didn't load). */
  onFail?: (code: number | null) => void;
  className?: string;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const live = useRef<YTPlayer | null>(null);
  const failRef = useRef(onFail);
  const want = useVideoSound();
  const covered = useCovered();
  const coveredRef = useRef(covered);
  const sourceKey = `${videoId ?? ""}|${channelId ?? ""}`;
  const [failed, setFailed] = useState<string | null>(null);
  const isFailed = failed === sourceKey;

  useEffect(() => {
    failRef.current = onFail;
  }, [onFail]);

  // Paused while one of our sheets covers it; back on when it closes.
  useEffect(() => {
    coveredRef.current = covered;
    const p = live.current;
    if (!p || !sound.get().ready) return;
    try {
      if (covered) p.pauseVideo();
      else if (document.visibilityState === "visible") p.playVideo();
    } catch {
      // player gone
    }
  }, [covered, sound]);

  // Mount while active; pause + mute on leave, destroy once the swipe has settled.
  useEffect(() => {
    const host$ = slot.current;
    if (!active || isFailed || !host$ || (!videoId && !channelId)) return;
    let cancelled = false;
    let player: YTPlayer | null = null;
    let firstPlay = true;
    const box = document.createElement("div");
    box.style.cssText = "position:absolute;inset:0";
    host$.appendChild(box);
    const mountPoint = document.createElement("div");
    box.appendChild(mountPoint);

    const fail = (code: number | null) => {
      if (cancelled) return;
      cancelled = true;
      try {
        player?.destroy();
      } catch {
        // already gone
      }
      box.remove();
      live.current = null;
      sound.bind(null);
      setFailed(sourceKey);
      failRef.current?.(code);
    };

    const events = {
      onReady: (e: { target: YTPlayer }) => {
        if (cancelled) return;
        e.target.mute();
        if (!coveredRef.current) e.target.playVideo();
        sound.set({ ready: true, muted: true });
        // No polling of isMuted(): it lags our own unMute() and read as "muted" switched sound
        // off for the whole visit. With controls=0 the player has no volume UI to follow.
      },
      onStateChange: (e: { target: YTPlayer; data: number }) => {
        if (cancelled || e.data !== YTState.PLAYING || !firstPlay) return;
        firstPlay = false;
        if (isVideoSoundWanted() && e.target.isMuted()) {
          e.target.unMute();
          sound.set({ muted: false });
          unmuteOrFallBack(e.target, sound);
        }
      },
      onError: (e: { data: number }) => fail(e.data),
    };

    loadYouTubeApi()
      .then((YT) => {
        if (cancelled) return;
        const origin = window.location.origin;
        if (videoId) {
          player = new YT.Player(mountPoint, {
            videoId,
            host,
            width: "100%",
            height: "100%",
            playerVars: {
              autoplay: 1,
              // No YouTube control layer over the host or captions (2026-12-03); sound is the
              // header switch. YouTube retired modestbranding (no effect); passed as asked.
              controls: 0,
              modestbranding: 1,
              playsinline: 1,
              rel: 0,
              origin,
              // Shorts loop like they do on YouTube (documented: loop + playlist of the same id).
              ...(kind === "short" ? { loop: 1, playlist: videoId } : {}),
            },
            events,
          });
        } else {
          const iframe = document.createElement("iframe");
          iframe.src = `${host}/embed/live_stream?channel=${encodeURIComponent(channelId!)}&enablejsapi=1&autoplay=1&controls=0&modestbranding=1&playsinline=1&rel=0&origin=${encodeURIComponent(origin)}`;
          iframe.title = title;
          iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
          iframe.allowFullscreen = true;
          iframe.width = "100%";
          iframe.height = "100%";
          iframe.style.border = "0";
          mountPoint.replaceWith(iframe);
          player = new YT.Player(iframe, { events });
        }
        live.current = player;
        sound.bind(player);
      })
      .catch(() => fail(null));

    const onVis = () => {
      const p = live.current;
      if (!p) return;
      try {
        if (document.visibilityState === "hidden") p.pauseVideo();
        else if (!coveredRef.current) p.playVideo();
      } catch {
        // player gone
      }
    };
    document.addEventListener("visibilitychange", onVis);

    return () => {
      document.removeEventListener("visibilitychange", onVis);
      if (cancelled) return;
      cancelled = true;
      const p = player;
      try {
        p?.pauseVideo();
        p?.mute();
      } catch {
        // not ready yet
      }
      live.current = null;
      sound.bind(null);
      window.setTimeout(() => {
        try {
          p?.destroy();
        } catch {
          // already gone
        }
        box.remove();
      }, 450);
    };
  }, [active, isFailed, videoId, channelId, sourceKey, kind, host, title, sound]);

  // The app's sound switch (header SoundToggle) and the arm state drive the active player.
  useEffect(() => {
    const p = live.current;
    if (!p || !sound.get().ready) return;
    try {
      if (!want && !p.isMuted()) {
        p.mute();
        sound.set({ muted: true });
      } else if (want && p.isMuted()) {
        p.unMute();
        sound.set({ muted: false });
        unmuteOrFallBack(p, sound);
      }
    } catch {
      // player gone
    }
  }, [want, sound]);

  const showPoster = near || active;
  return (
    <div className={cn("relative overflow-hidden bg-black", className)}>
      {showPoster && <Poster urls={posters} />}
      <div ref={slot} className="absolute inset-0" />
      {isFailed && (
        <a
          href={watchHref}
          target="_blank"
          rel="noreferrer"
          onClick={() => play("click")}
          className="type-display absolute top-1/2 left-1/2 inline-flex h-10 -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full bg-black/80 px-4 text-[11px] tracking-[0.08em] whitespace-nowrap text-fg ring-1 ring-white/20 hover:bg-black"
        >
          WATCH ON YOUTUBE
          <IconExternal size={13} />
        </a>
      )}
    </div>
  );
}
