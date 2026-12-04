import clsx, { type ClassValue } from "clsx";

export function cn(...inputs: ClassValue[]) {
  return clsx(inputs);
}

/** Lime (#B8FF2C) -> crimson (#FF2E5B) ramp used by every echo trail. t in [0,1]. */
export function echoColor(t: number, alpha = 1) {
  const a = [184, 255, 44];
  const b = [255, 46, 91];
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * Math.min(1, Math.max(0, t))));
  return alpha >= 1 ? `rgb(${c[0]} ${c[1]} ${c[2]})` : `rgb(${c[0]} ${c[1]} ${c[2]} / ${alpha})`;
}
