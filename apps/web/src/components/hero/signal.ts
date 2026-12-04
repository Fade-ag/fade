/**
 * Tiny mutable channel from the landing UI to the hero canvas (no re-renders).
 * The canvas reads it every frame.
 */
export const heroSignal = {
  /** 0..1 while the CTA is hovered/pressed: the echo stream speeds up. */
  charge: 0,
  /** performance.now() of the last burst request (CTA press). */
  burstAt: 0,
};

export function heroBurst() {
  heroSignal.burstAt = performance.now();
}
