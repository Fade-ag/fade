"use client";

import { useState } from "react";
import { posterUrls, watchUrl } from "@/lib/video/channels";
import type { VideoReelRow } from "@/lib/video/types";
import { PairDock } from "./Dock";
import { Ago, ChannelLink, REEL_FRAME, ReelField, WatchLink } from "./parts";
import { useSoundLink, YouTubePlayer } from "./YouTubePlayer";

/** Dark see-through glass: the video stays visible under the market ("transparent grey"). */
const DOCK_GLASS =
  "rounded-[18px] border border-white/10 bg-[rgb(10_11_14/0.42)] p-3 shadow-[inset_0_1px_0_rgb(255_255_255/0.1),0_18px_40px_-20px_rgb(0_0_0/0.9)] backdrop-blur-md backdrop-saturate-150";

/**
 * A news clip reel.
 * - Shorts fill the reel like a real reel (2026-12-03): the 9:16 player runs the full
 *   height, centered (a phone trims a few px off its sides), and the channel row and the paired
 *   market float over it on soft shades. A bare layer over the video keeps swipes in the feed (the
 *   cross-origin player would swallow them); no pause or rewind ever shows. Covering the player
 *   breaks YouTube's no-overlay lines (docs/qa/youtube-embeds.md).
 * - 16:9 clips keep the framed layout: the player between the channel row and the dock.
 */
export function VideoReel({ video, active, near }: { video: VideoReelRow; active: boolean; near: boolean; wide?: boolean }) {
  const sound = useSoundLink();
  const [failed, setFailed] = useState(false);
  const href = watchUrl(video.video_id, video.kind);
  const short = video.kind === "short";

  const player = (
    <YouTubePlayer
      videoId={video.video_id}
      kind={video.kind}
      title={video.title}
      posters={posterUrls(video.video_id, video.kind)}
      watchHref={href}
      active={active}
      near={near}
      sound={sound}
      onFail={() => setFailed(true)}
      className={short ? "h-full w-full" : "aspect-video min-h-[200px] w-full ring-1 ring-line-2"}
    />
  );
  const header = (
    <>
      <ChannelLink channelId={video.channel_id} title={video.channel_title} className="shrink" />
      <Ago iso={video.published_at} />
      <WatchLink href={href} className="ml-auto" />
    </>
  );

  if (!short) {
    return (
      <article className={REEL_FRAME} aria-label={video.title}>
        <ReelField />
        <header className="relative flex h-7 items-center gap-2">{header}</header>
        <div className="relative mt-2.5 flex min-h-0 flex-1 items-center justify-center">{player}</div>
        <PairDock video={video} active={active} near={near} compact className="glass relative mt-3 rounded-[18px] p-3" />
      </article>
    );
  }

  return (
    <article
      aria-label={video.title}
      className="relative mx-auto aspect-[9/16] h-full max-w-[min(100%,560px)] overflow-hidden bg-black md:rounded-[20px] md:ring-1 md:ring-white/10"
    >
      <div className="absolute top-0 left-1/2 aspect-[9/16] h-full -translate-x-1/2">{player}</div>
      {/* a failed embed shows YouTube's poster + WATCH ON YOUTUBE: nothing over it */}
      {!failed && <SwipeLayer />}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-10 h-44 bg-[linear-gradient(to_bottom,rgb(0_0_0/0.8),rgb(0_0_0/0.45)_45%,transparent)]" />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-[45%] bg-[linear-gradient(to_top,rgb(0_0_0/0.75),rgb(0_0_0/0.3)_55%,transparent)]"
      />
      <header className="absolute inset-x-3 top-[56px] z-20 flex h-7 items-center gap-2 [text-shadow:0_1px_8px_rgb(0_0_0/0.9)] md:inset-x-4">{header}</header>
      <div className="absolute inset-x-0 bottom-0 z-20 p-3 md:p-4">
        <PairDock video={video} active={active} near={near} compact className={DOCK_GLASS} />
      </div>
    </article>
  );
}

/**
 * Covers the video only (header and dock sit above it) so a swipe on the video moves the feed:
 * the cross-origin player would swallow it. No tap actions and nothing drawn: no pause, no
 * rewind (2026-12-03). A first tap still gives the visit sound (lib/video/sound).
 */
function SwipeLayer() {
  return <div aria-hidden className="absolute inset-0 z-[5]" />;
}
