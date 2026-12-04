import { echoColor } from "@/lib/cn";
import { GoButton } from "./GoButton";

/** Minimal branded 404: echoing numerals, one label, one way out. */
export function NotFoundPanel({ label, cta = "BACK TO LIVE", href = "/app" }: { label: string; cta?: string; href?: string }) {
  return (
    <div className="flex min-h-[calc(100dvh-var(--top-h)-var(--tab-h))] flex-col items-center justify-center gap-8 overflow-hidden px-6">
      <div className="relative" aria-hidden>
        {[4, 3, 2, 1].map((i) => (
          <span
            key={i}
            className="type-display absolute inset-0 text-[132px] leading-none text-transparent md:text-[200px]"
            style={{
              WebkitTextStroke: `1.5px ${echoColor(i / 4, 0.9 - i * 0.16)}`,
              transform: `translate(${i * 10}px, ${i * 7}px)`,
            }}
          >
            404
          </span>
        ))}
        <span className="type-display relative block text-[132px] leading-none text-fg md:text-[200px]">404</span>
      </div>
      <div className="flex flex-col items-center gap-5">
        <h1 className="type-label text-[12px] text-fg">{label}</h1>
        <GoButton href={href} tone="chrome" size="lg">
          {cta}
        </GoButton>
      </div>
    </div>
  );
}
