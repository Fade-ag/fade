import wordmark from "./wordmark.json";

const { x1, y1, x2, y2 } = wordmark.bounds;
export const WORDMARK_VIEWBOX = `${x1} ${y1} ${x2 - x1} ${y2 - y1}`;
export const WORDMARK_ASPECT = (x2 - x1) / (y2 - y1);

/** FADE wordmark (Archivo Expanded Black outlines). Sized by height via className. */
export function Wordmark({ className, title = "FADE" }: { className?: string; title?: string }) {
  return (
    <svg viewBox={WORDMARK_VIEWBOX} className={className} role="img" aria-label={title}>
      <path d={wordmark.d} fill="currentColor" />
    </svg>
  );
}
