"use client";

import { getTimeScale, prefersReducedMotion, setSlowmo } from "./time";

/**
 * Imperative FX. Client-only; every call is a safe no-op on the server and before
 * <FxLayer /> mounts (shake works without it). Reduced motion: no shake, no slow-mo,
 * minimal sparks.
 */

export type FxTone = "gold" | "ride" | "fade";
export type FxPower = 1 | 2 | 3;

export interface SparkOptions {
  /** Viewport px (clientX / clientY space). */
  x: number;
  y: number;
  power?: FxPower;
  tone?: FxTone;
}

export interface FxHost {
  sparks(o: { x: number; y: number; power: FxPower; tone: FxTone }): void;
  flash(tone: FxTone): void;
  /** Slow-mo heartbeat: the screen edges throb. */
  beat?(urgency: number): void;
}

let host: FxHost | null = null;

/** Called by <FxLayer />. Returns the unregister function. */
export function registerFxHost(h: FxHost) {
  host = h;
  return () => {
    if (host === h) host = null;
  };
}

/** Internal: the finale heartbeat (PriceChart) pulses the FX layer. */
export function fxBeat(urgency = 0) {
  if (typeof window === "undefined" || !host?.beat || prefersReducedMotion()) return;
  host.beat(urgency);
}

const SHAKE_AMP = [0, 3, 6.5, 12] as const;

function shakeTargets(): HTMLElement[] {
  const all = Array.from(document.querySelectorAll<HTMLElement>("[data-fx-shake]"));
  // Outermost only, so nested targets don't double up.
  return all.filter((el) => !el.parentElement?.closest("[data-fx-shake]"));
}

export const fx = {
  /** Spark burst at viewport px. */
  sparks(o: SparkOptions) {
    if (typeof window === "undefined" || !host) return;
    if (!Number.isFinite(o.x) || !Number.isFinite(o.y)) return;
    host.sparks({ x: o.x, y: o.y, power: o.power ?? 1, tone: o.tone ?? "gold" });
  },

  /** Spark burst from the center of an element (skipped when it is off screen). */
  sparksAt(el: Element | null | undefined, opts: Omit<SparkOptions, "x" | "y"> = {}) {
    if (typeof window === "undefined" || !host || !el) return;
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.right < 0 || r.top > window.innerHeight || r.left > window.innerWidth) return;
    fx.sparks({ ...opts, x: r.left + r.width / 2, y: r.top + r.height / 2 });
  },

  /** Shakes the element marked [data-fx-shake] (the app shell). */
  shake(power: FxPower = 1) {
    if (typeof document === "undefined" || prefersReducedMotion()) return;
    const amp = SHAKE_AMP[power] ?? SHAKE_AMP[1];
    const steps = 7 + power * 2;
    const frames: Keyframe[] = [];
    for (let i = 0; i < steps; i++) {
      const decay = Math.pow(1 - i / steps, 1.6);
      const x = (Math.random() * 2 - 1) * amp * decay;
      const y = (Math.random() * 2 - 1) * amp * 0.7 * decay;
      const r = (Math.random() * 2 - 1) * amp * 0.07 * decay;
      frames.push({ transform: `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${r.toFixed(3)}deg)` });
    }
    frames.push({ transform: "translate3d(0, 0, 0) rotate(0deg)" });
    const dilate = Math.min(2.2, 1 / getTimeScale());
    for (const el of shakeTargets()) {
      el.animate(frames, { duration: (220 + power * 90) * dilate, easing: "linear", composite: "add" });
    }
  },

  /** Quick tinted full-screen fade. */
  flash(tone: FxTone) {
    if (typeof window === "undefined" || !host) return;
    host.flash(tone);
  },

  /** Global slow-mo (time scale 0.25 while on). Off under reduced motion. */
  slowmo(on: boolean) {
    setSlowmo(on);
  },
};

export { useTimeScale, getTimeScale, holdSlowmo, prefersReducedMotion, SLOWMO_SCALE } from "./time";
