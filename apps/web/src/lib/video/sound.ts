"use client";

import { useSyncExternalStore } from "react";
import { sfx, useSfx } from "@/lib/sfx";

/**
 * Video sound, on the app's one sound switch (the header SoundToggle / "fade:sfx"; reels have
 * no sound button and the player shows no controls):
 * - videos start muted (browsers want a gesture per visit before sound plays); the visit's first
 *   tap or key, with the app's sound on, gives the active video sound, and every one after it;
 * - while a muted video is on screen the switch shows sound off, and its tap unmutes that video
 *   inside the tap (turning the app's sound on); from then on the active video plays with sound
 *   while the app's sound is on;
 * - otherwise the tap flips the app's sound; off mutes every video.
 * The arm is not persisted.
 */

let armed = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};

export function armVideoSound() {
  if (!sfx.isEnabled()) sfx.setEnabled(true);
  if (armed) return;
  armed = true;
  emit();
}

export function disarmVideoSound() {
  if (!armed) return;
  armed = false;
  emit();
}

export function isVideoSoundWanted(): boolean {
  return armed && sfx.isEnabled();
}

/** true = the active video should have sound. */
export function useVideoSound(): boolean {
  const { on } = useSfx();
  const isArmed = useSyncExternalStore(subscribe, () => armed, () => false);
  return isArmed && on;
}

// A visit's first tap, click or key arms video sound while the app's sound is on (reels
// autoplay with sound). Browsers allow sound only after a gesture; pointerup is when a touch counts.
if (typeof window !== "undefined") {
  const first = () => {
    window.removeEventListener("pointerup", first, true);
    window.removeEventListener("keydown", first, true);
    if (sfx.isEnabled()) armVideoSound();
  };
  window.addEventListener("pointerup", first, true);
  window.addEventListener("keydown", first, true);
}

// ---------------------------------------------------------------- the player on screen

/** What the header switch needs from the player on screen (YouTubePlayer's SoundLink). */
export interface OnScreenVideo {
  get(): { ready: boolean; muted: boolean };
  /** Unmute or mute now, inside the caller's tap (some browsers only unmute inside one). */
  toggle(): void;
}

let onScreen: OnScreenVideo | null = null;
let onScreenMuted: boolean | null = null;

/** Player side, on every sound change of a link. One player is up at a time. */
export function reportVideoSound(link: OnScreenVideo, s: { ready: boolean; muted: boolean }) {
  if (s.ready) onScreen = link;
  else if (onScreen === link) onScreen = null;
  else return;
  const muted = onScreen ? s.muted : null;
  if (muted === onScreenMuted) return;
  onScreenMuted = muted;
  emit();
}

/** null: no video is playing; else whether the playing one is muted. */
export function useOnScreenVideoMuted(): boolean | null {
  return useSyncExternalStore(subscribe, () => onScreenMuted, () => null);
}

/** The header switch's tap. */
export function toggleAppSound() {
  if (onScreen?.get().muted) {
    onScreen.toggle();
    return;
  }
  if (sfx.isEnabled()) {
    sfx.setEnabled(false);
    disarmVideoSound();
  } else {
    armVideoSound();
    sfx.click();
  }
}
