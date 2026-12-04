"use client";

import { useEffect, useRef } from "react";
import { useSfx } from "@/lib/sfx";

/** YouTube video id from an official embed / watch / shorts URL, or null. */
function youTubeId(url: string): string | null {
  try {
    const u = new URL(url);
    if (!/(^|\.)youtube(-nocookie)?\.com$/.test(u.hostname) && u.hostname !== "youtu.be") return null;
    const m = u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{6,20})/) ?? (u.hostname === "youtu.be" ? u.pathname.match(/^\/([\w-]{6,20})/) : null);
    return m?.[1] ?? u.searchParams.get("v");
  } catch {
    return null;
  }
}

/**
 * Optional official media on a reel: a YouTube embed (muted, looping) or a direct video
 * file. Mounted only on the active reel and its neighbors; plays only on the active one.
 * Sound follows the header mute toggle (default muted). Nothing covers the player.
 */
export function ReelMedia({ embedUrl, videoUrl, active, className }: { embedUrl: string | null; videoUrl: string | null; active: boolean; className?: string }) {
  const { on } = useSfx();
  const audible = on && active;
  const frame = useRef<HTMLIFrameElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const id = embedUrl ? youTubeId(embedUrl) : null;

  useEffect(() => {
    const w = frame.current?.contentWindow;
    if (!w) return;
    const cmd = (func: string) => w.postMessage(JSON.stringify({ event: "command", func, args: [] }), "*");
    cmd(audible ? "unMute" : "mute");
    cmd(active ? "playVideo" : "pauseVideo");
  }, [audible, active]);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    v.muted = !audible;
    if (active) void v.play().catch(() => {});
    else v.pause();
  }, [audible, active]);

  if (id) {
    const src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&loop=1&playlist=${id}&controls=0&playsinline=1&rel=0&enablejsapi=1`;
    return (
      <div className={className}>
        <iframe
          ref={frame}
          src={src}
          title="Video"
          allow="autoplay; encrypted-media; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
          className="h-full w-full rounded-[16px] border-0"
        />
      </div>
    );
  }
  if (videoUrl && /^https:\/\//.test(videoUrl)) {
    return (
      <div className={className}>
        <video ref={video} src={videoUrl} muted loop playsInline preload="metadata" className="h-full w-full rounded-[16px] object-cover" />
      </div>
    );
  }
  return null;
}
