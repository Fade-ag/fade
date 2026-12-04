"use client";

import { cn } from "@/lib/cn";
import { useSfx } from "@/lib/sfx";
import { toggleAppSound, useOnScreenVideoMuted } from "@/lib/video/sound";
import { IconSoundOff, IconSoundOn } from "./Icons";

/** The app's one sound switch. With a video on screen it shows (and sets) that video's sound. */
export function SoundToggle({ className }: { className?: string }) {
  const { on } = useSfx();
  const videoMuted = useOnScreenVideoMuted();
  const audible = videoMuted === null ? on : !videoMuted;
  return (
    <button
      type="button"
      onClick={toggleAppSound}
      aria-label={audible ? "Mute sound" : "Turn sound on"}
      aria-pressed={audible}
      className={cn(
        "inline-flex h-9 w-9 items-center justify-center rounded-full text-mute transition-colors hover:bg-white/5 hover:text-fg",
        className,
      )}
    >
      {audible ? <IconSoundOn size={18} /> : <IconSoundOff size={18} />}
    </button>
  );
}
