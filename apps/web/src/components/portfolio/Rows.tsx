"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { Num } from "@/components/ui/Num";
import { cn } from "@/lib/cn";
import { countdown, mult, pct, price as fmtPrice, usd } from "@/lib/format";
import { prefersReducedMotion } from "@/lib/fx";
import { play } from "@/lib/hooks/sound";
import { useNow } from "@/lib/hooks/useNow";
import type { FadeBet, Holding, MarketState } from "@/lib/portfolio/types";

/** Background flash on every live change: lime up, crimson down. */
export function Flash({ value, children, className }: { value: number; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const prev = useRef(value);
  useEffect(() => {
    const before = prev.current;
    prev.current = value;
    const el = ref.current;
    if (!el || before === value || prefersReducedMotion()) return;
    el.animate(
      [{ backgroundColor: value > before ? "rgb(184 255 44 / 0.22)" : "rgb(255 46 91 / 0.22)" }, { backgroundColor: "rgb(0 0 0 / 0)" }],
      { duration: 800, easing: "cubic-bezier(.2,.7,.2,1)" },
    );
  }, [value]);
  return (
    <span ref={ref} className={cn("-mx-1 rounded-md px-1", className)}>
      {children}
    </span>
  );
}

/** Ticker monogram tile (no third-party logos). */
export function TickerBadge({ symbol, tone = "chrome", className }: { symbol: string; tone?: "chrome" | "ride" | "fade" | "gold"; className?: string }) {
  const text = symbol.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase() || "?";
  return (
    <span
      aria-hidden
      className={cn(
        "relative flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-[12px] ring-1",
        tone === "ride" && "bg-ride/10 text-ride ring-ride/30",
        tone === "fade" && "bg-fade/10 text-fade ring-fade/30",
        tone === "gold" && "bg-gold/10 text-gold ring-gold/35",
        tone === "chrome" && "bg-white/[0.05] text-fg ring-line-2",
        className,
      )}
    >
      <span className={cn("type-display leading-none", text.length > 3 ? "text-[9px]" : "text-[11px]")}>{text}</span>
    </span>
  );
}

export function ChangePct({ value, className }: { value: number | null; className?: string }) {
  if (value == null || !Number.isFinite(value)) return <span className={cn("num text-[12px] text-dim", className)}>—</span>;
  return (
    <span className={cn("num text-[12px]", value > 0 ? "text-ride" : value < 0 ? "text-fade" : "text-mute", className)}>
      {pct(value)}
    </span>
  );
}

export function MarketTag({ market }: { market: MarketState | null }) {
  if (market !== "closed") return null;
  return <span className="type-label rounded-full bg-white/[0.05] px-1.5 py-1 text-[9px] text-mute ring-1 ring-line">CLOSED</span>;
}

function amountText(n: number) {
  const a = Math.abs(n);
  const digits = a >= 1000 ? 0 : a >= 1 ? 2 : a >= 0.01 ? 4 : 6;
  return n.toLocaleString("en-US", { maximumFractionDigits: digits });
}

/** Wallet / brokerage position. Tapping toggles LIVE ACTION for this bag underneath. */
export function HoldingRow({
  h,
  open,
  onToggle,
  children,
}: {
  h: Holding;
  open: boolean;
  onToggle?: () => void;
  children?: ReactNode;
}) {
  const value = h.value ?? 0;
  const plain = h.amount == null; // CASH / OTHER / DEBT
  const body = (
    <>
      <TickerBadge symbol={h.symbol} tone={h.symbol === "CASH" ? "chrome" : h.change24hPct != null && h.change24hPct < 0 ? "fade" : h.change24hPct ? "ride" : "chrome"} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-[15px] font-semibold tracking-[-0.01em] text-fg">{h.symbol}</span>
          <MarketTag market={h.market} />
        </span>
        <span className="num mt-1 block truncate text-[11.5px] text-mute">
          {plain ? (h.account ?? h.name) : `${amountText(h.amount!)} · ${h.price != null ? fmtPrice(h.price) : "—"}`}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end">
        <Flash value={value}>
          <Num value={value} format="usdCents" className={cn("text-[15px] font-semibold", value < 0 ? "text-fade" : "text-fg")} />
        </Flash>
        <ChangePct value={h.change24hPct} className="mt-1" />
      </span>
    </>
  );
  return (
    <li className="border-b border-line last:border-b-0">
      {onToggle ? (
        <button
          type="button"
          onClick={() => {
            play("click");
            onToggle();
          }}
          aria-expanded={open}
          className={cn("-mx-3 flex w-[calc(100%+1.5rem)] items-center gap-3 px-3 py-3 text-left transition-colors hover:bg-white/[0.025]", open && "bg-white/[0.03]")}
        >
          {body}
        </button>
      ) : (
        <div className="flex items-center gap-3 py-3">{body}</div>
      )}
      {open && children}
    </li>
  );
}

function sideTone(side: FadeBet["side"]) {
  return side === "ride" ? "text-ride" : side === "fade" ? "text-fade" : "text-fg";
}

/** FADE position: live payout if each side wins, countdown, tap -> /b/{slug}. */
export function BetRow({ h }: { h: Holding }) {
  const b = h.bet!;
  const now = useNow();
  const open = b.status === "open";
  const closeMs = Date.parse(b.closeAt);
  const expiryMs = Date.parse(b.expiryAt);
  const locked = open && now > 0 && now >= closeMs;
  const left = now > 0 ? Math.max(0, ((locked ? expiryMs : closeMs) - now) / 1000) : null;
  const stake = b.rideStake + b.fadeStake;
  const best = Math.max(b.rideStake > 0 ? b.ifRide : 0, b.fadeStake > 0 ? b.ifFade : 0);
  return (
    <li className="border-b border-line last:border-b-0">
      <Link
        href={`/b/${b.slug}`}
        onClick={() => play("whoosh")}
        className="-mx-3 flex items-center gap-3 px-3 py-3 transition-colors hover:bg-white/[0.025]"
      >
        <TickerBadge symbol={b.asset} tone={open ? (b.side === "fade" ? "fade" : "ride") : "gold"} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="truncate text-[15px] font-semibold tracking-[-0.01em] text-fg">{h.name}</span>
          </span>
          <span className="num mt-1 flex flex-wrap items-baseline gap-x-2 text-[11.5px] text-mute">
            {b.rideStake > 0 && (
              <span>
                <span className="text-ride">RIDE</span> {usd(b.rideStake)}
              </span>
            )}
            {b.fadeStake > 0 && (
              <span>
                <span className="text-fade">FADE</span> {usd(b.fadeStake)}
              </span>
            )}
            {open && left != null && (
              <span className="text-dim">
                {locked ? "ENDS" : "CLOSES"} {countdown(left)}
              </span>
            )}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end">
          {open ? (
            <>
              <Flash value={best}>
                <Num value={best} format="usdCents" className={cn("text-[15px] font-semibold", sideTone(b.side))} />
              </Flash>
              <span className="type-label mt-1 text-[9.5px]">
                IF WIN · <span className="num text-fg/80">{mult(stake > 0 ? best / stake : 0)}</span>
              </span>
            </>
          ) : (
            <>
              <Num value={b.claimable} format="usdCents" className="text-[15px] font-semibold text-gold" />
              <span className="type-label mt-1 text-[9.5px] text-gold/80">{b.status === "void" ? "REFUND" : "PRINTED"} · CLAIM</span>
            </>
          )}
        </span>
      </Link>
    </li>
  );
}

/** Section header: label left, a number or control right. */
export function SectionHead({ label, right, className }: { label: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-h-8 items-center justify-between gap-3", className)}>
      <h2 className="type-label text-fg/80">{label}</h2>
      {right}
    </div>
  );
}
