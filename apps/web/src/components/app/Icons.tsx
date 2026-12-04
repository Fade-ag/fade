import type { SVGProps } from "react";

/** Hand-tuned 20px line icons (1.75 stroke, currentColor). */

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 20, children, ...rest }: P) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...rest}
    >
      {children}
    </svg>
  );
}

export const IconSoundOn = (p: P) => (
  <Svg {...p}>
    <path d="M3.5 8v4h3l4 3.5v-11L6.5 8z" />
    <path d="M13.5 7.2a4 4 0 0 1 0 5.6M15.8 5a7 7 0 0 1 0 10" />
  </Svg>
);

export const IconSoundOff = (p: P) => (
  <Svg {...p}>
    <path d="M3.5 8v4h3l4 3.5v-11L6.5 8z" />
    <path d="m13.5 8 4 4m0-4-4 4" />
  </Svg>
);

export const IconChevronLeft = (p: P) => (
  <Svg {...p}>
    <path d="M12.5 4.5 7 10l5.5 5.5" />
  </Svg>
);

export const IconPlus = (p: P) => (
  <Svg {...p}>
    <path d="M10 4v12M4 10h12" />
  </Svg>
);

export const IconShare = (p: P) => (
  <Svg {...p}>
    <path d="M10 12.5V3.5M6.5 7 10 3.5 13.5 7" />
    <path d="M5 10.5v5h10v-5" />
  </Svg>
);

export const IconCopy = (p: P) => (
  <Svg {...p}>
    <rect x="7" y="7" width="9" height="9" rx="2" />
    <path d="M13 4.5H6A1.5 1.5 0 0 0 4.5 6v7" />
  </Svg>
);

export const IconClose = (p: P) => (
  <Svg {...p}>
    <path d="m5 5 10 10M15 5 5 15" />
  </Svg>
);

export const IconExternal = (p: P) => (
  <Svg {...p}>
    <path d="M8.5 4.5h-4v11h11v-4M11.5 4.5h4v4M15.5 4.5 9 11" />
  </Svg>
);

export const IconX = ({ size = 16, ...p }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden {...p}>
    <path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.36 5.77zm-1.08 16.2h1.7L7.4 4.73H5.58z" />
  </svg>
);

const ROSETTE = Array.from({ length: 24 }, (_, i) => {
  const a = (i / 24) * Math.PI * 2 - Math.PI / 2;
  const r = i % 2 === 0 ? 10 : 8.6;
  return `${(10 + r * Math.cos(a)).toFixed(2)},${(10 + r * Math.sin(a)).toFixed(2)}`;
}).join(" ");

/** Verified tick: lime rosette, ink check. */
export function VerifiedTick({ size = 15, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" className={className} role="img" aria-label="Verified call">
      <polygon points={ROSETTE} fill="var(--color-ride)" />
      <path d="m6.4 10.2 2.4 2.4 4.8-5" fill="none" stroke="var(--color-ink)" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Lightning bolt (1H BLITZ: the house's rolling hourly markets). Filled, currentColor. */
export function IconBolt({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" className={className} aria-hidden>
      <path d="M11.6 1.6 4.2 11.2h4.9l-1.3 7.2 7.6-9.9h-5z" fill="currentColor" />
    </svg>
  );
}

/** Gold crown for #1 (filled: it's a reward mark, not a line icon). */
export function IconCrown({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" className={className} role="img" aria-label="Number one">
      <path d="M2.6 6.2 6.6 9.6 10 3.6l3.4 6 4-3.4-1.6 9H4.2z" fill="#f5c542" stroke="#b9860f" strokeWidth={0.6} strokeLinejoin="round" />
      <path d="M5.2 13.2h9.6" stroke="#ffe7a3" strokeWidth={1} strokeLinecap="round" opacity={0.8} />
      <path d="M4.4 16.6h11.2" stroke="#f5c542" strokeWidth={1.6} strokeLinecap="round" />
    </svg>
  );
}

/** Gold flame for win streaks. */
export function IconFlame({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" className={className} role="img" aria-label="Win streak">
      <path
        d="M10.4 1.8c.5 3-1.9 4.4-3.3 6.4-1.2 1.6-1.9 3.2-1.5 5.1.5 2.6 2.7 4.7 5.4 4.7 3 0 5.2-2.3 5.2-5.3 0-2.2-1.1-3.6-2.1-4.9-.3 1.3-.9 2.2-1.9 2.6.5-3.3-.4-6.6-1.8-8.6Z"
        fill="#f5c542"
      />
      <path d="M10.3 10.6c-1.4 1.3-2.2 2.4-2.2 3.7 0 1.4 1 2.4 2.3 2.4s2.3-1 2.3-2.4c0-1.1-.6-1.9-1.3-2.6-.1.7-.5 1.1-1 1.3.2-.8.1-1.6-.1-2.4Z" fill="#fff3c4" />
    </svg>
  );
}
