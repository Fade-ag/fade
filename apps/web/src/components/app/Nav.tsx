"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { cn } from "@/lib/cn";
import { useCreateSheet } from "@/components/create/CreateContext";
import { IconPlus } from "./Icons";

export const NAV = [
  { href: "/app", label: "LIVE", also: ["/b/"] },
  { href: "/ranks", label: "RANKS", also: ["/k/"] },
  { href: "/portfolio", label: "PORTFOLIO", also: [] },
] as const;

function isActive(pathname: string, item: (typeof NAV)[number]) {
  return pathname === item.href || pathname.startsWith(`${item.href}/`) || item.also.some((p) => pathname.startsWith(p));
}

/** Reads the URL, so it sits in its own Suspense leaf: the links themselves stay in the static shell. */
function ActiveMark({ item, variant }: { item: (typeof NAV)[number]; variant: "top" | "tab" }) {
  const pathname = usePathname();
  if (!isActive(pathname, item)) return null;
  return variant === "top" ? (
    <span
      data-active
      className="absolute inset-x-3 -bottom-px h-px bg-ride shadow-[0_0_10px_rgb(184_255_44/0.9)]"
    />
  ) : (
    <span data-active className="absolute top-0 left-1/2 h-[2px] w-6 -translate-x-1/2 rounded-b bg-ride shadow-[0_0_12px_rgb(184_255_44/0.9)]" />
  );
}

export function TopNav() {
  return (
    <nav aria-label="Primary" className="hidden h-full items-stretch md:flex">
      {NAV.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className="type-label relative inline-flex items-center px-3 transition-colors hover:text-fg has-data-active:text-fg"
        >
          <Suspense fallback={null}>
            <ActiveMark item={item} variant="top" />
          </Suspense>
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

/** Mobile bottom tabs: LIVE · RANKS · + CREATE · PORTFOLIO. Hidden on screens that bring their own dock. */
export function TabBar() {
  const { open } = useCreateSheet();
  return (
    <nav
      aria-label="Tabs"
      className={cn(
        "fixed inset-x-0 bottom-0 z-40 border-t border-line bg-ink/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden",
        "[body:has([data-dock])_&]:hidden",
      )}
    >
      <div className="grid h-[60px] grid-cols-[1fr_1fr_auto_1fr] items-stretch">
        <TabLink item={NAV[0]} />
        <TabLink item={NAV[1]} />
        <div className="flex items-center justify-center px-1">
          <button
            type="button"
            onClick={open}
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[linear-gradient(180deg,#ffffff_0%,#e6e9ee_45%,#c3c8d0_100%)] pr-4 pl-3 text-ink shadow-[inset_0_1px_0_#fff,inset_0_-2px_0_rgb(0_0_0/0.15),0_10px_26px_-12px_rgb(255_255_255/0.45)] active:scale-[0.97]"
          >
            <IconPlus size={16} strokeWidth={2.4} />
            <span className="type-display text-[11px] tracking-[0.04em]">CREATE</span>
          </button>
        </div>
        <TabLink item={NAV[2]} />
      </div>
    </nav>
  );
}

function TabLink({ item }: { item: (typeof NAV)[number] }) {
  return (
    <Link
      href={item.href}
      className="type-label relative flex items-center justify-center transition-colors has-data-active:text-fg"
    >
      <Suspense fallback={null}>
        <ActiveMark item={item} variant="tab" />
      </Suspense>
      {item.label}
    </Link>
  );
}
