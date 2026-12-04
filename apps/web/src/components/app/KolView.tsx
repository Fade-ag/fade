"use client";

import Link from "next/link";
import { motion } from "motion/react";
import type { ReactNode } from "react";
import { Avatar } from "@/components/app/Avatar";
import { IconChevronLeft, IconX, VerifiedTick } from "@/components/app/Icons";
import { BattleCard } from "@/components/battle/BattleCard";
import { CreateButton } from "@/components/create/CreateButton";
import { Num } from "@/components/ui/Num";
import { cn } from "@/lib/cn";
import { losses, winRatePct } from "@/lib/data/shape";
import type { KolProfile } from "@/lib/data/queries";
import { play } from "@/lib/hooks/sound";
import type { BattleRow, KolStatsRow } from "@/lib/types";

/** /k/[handle]: the KOL's record (win rate, W–L, volume) and every call on FADE. */
export function KolView({
  handle,
  stats,
  profile,
  battles,
}: {
  handle: string;
  stats: KolStatsRow | null;
  profile: KolProfile | null;
  battles: BattleRow[];
}) {
  const first = battles[0];
  const name = profile?.name ?? stats?.name ?? first?.kol_name ?? null;
  const avatar = profile?.avatar_url ?? stats?.avatar_url ?? first?.kol_avatar_url ?? null;
  const live = battles.filter((b) => b.status === "open");
  const done = battles.filter((b) => b.status !== "open");
  const settled = stats?.settled ?? done.filter((b) => b.status === "settled").length;
  const wins = stats?.wins ?? done.filter((b) => b.status === "settled" && b.outcome === "ride").length;
  const rate = stats ? winRatePct(stats) : settled > 0 ? (wins / settled) * 100 : null;
  const volume = stats?.volume ?? battles.reduce((s, b) => s + b.ride_pool + b.fade_pool, 0);

  return (
    <div className="mx-auto w-full max-w-[1000px] px-5 pt-4 pb-12 md:px-10 md:pt-8">
      <Link
        href="/ranks"
        onClick={() => play("swipe")}
        className="type-label -ml-2 inline-flex h-9 items-center gap-1 rounded-full pr-3 pl-1 hover:text-fg"
      >
        <IconChevronLeft size={18} /> RANKS
      </Link>

      <header className="mt-3 flex items-end gap-4 md:gap-6">
        <motion.span initial={{ scale: 0.85, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 380, damping: 24 }}>
          <Avatar url={avatar} handle={handle} size={76} big className="md:size-[104px]!" />
        </motion.span>
        <div className="min-w-0 pb-1">
          <h1 className="type-display text-[clamp(26px,8.4vw,60px)] leading-[0.9] [overflow-wrap:anywhere]">@{handle}</h1>
          <div className="mt-2 flex items-center gap-2 text-mute">
            {name && <span className="truncate text-[14px]">{name}</span>}
            {profile?.verified_at && <VerifiedTick size={14} className="shrink-0" />}
            <a
              href={`https://x.com/${handle}`}
              target="_blank"
              rel="noreferrer"
              aria-label={`@${handle} on X`}
              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-dim ring-1 ring-line hover:text-fg"
            >
              <IconX size={12} />
            </a>
          </div>
        </div>
      </header>

      <dl className="mt-7 grid grid-cols-2 gap-px overflow-hidden rounded-card bg-line ring-1 ring-line md:grid-cols-4">
        <Stat label="WIN RATE">
          {rate == null ? (
            <span className="text-dim">—</span>
          ) : (
            <span className={cn("flex items-baseline", rate >= 50 ? "text-ride" : "text-fade")}>
              <Num value={rate} format="int" />
              <span className="text-[0.55em]">%</span>
            </span>
          )}
        </Stat>
        <Stat label="RECORD">
          <span className="flex items-baseline gap-1">
            <Num value={wins} format="int" />
            <span className="text-[0.55em] text-mute">W</span>
            <span className="text-dim">–</span>
            <Num value={stats ? losses(stats) : Math.max(0, settled - wins)} format="int" />
            <span className="text-[0.55em] text-mute">L</span>
          </span>
        </Stat>
        <Stat label="VOLUME">
          <Num value={volume} format="usdCompact" />
        </Stat>
        <Stat label="CALLS">
          <Num value={stats?.battles ?? battles.length} format="int" />
        </Stat>
      </dl>

      {battles.length === 0 ? (
        <div className="flex flex-col items-center py-16">
          <CreateButton size="lg" label="START ONE" />
        </div>
      ) : (
        <>
          {live.length > 0 && (
            <Section label="LIVE" count={live.length}>
              {live.map((b) => (
                <BattleCard key={b.slug} battle={b} />
              ))}
            </Section>
          )}
          {done.length > 0 && (
            <Section label="SETTLED" count={done.length}>
              {done.map((b) => (
                <BattleCard key={b.slug} battle={b} />
              ))}
            </Section>
          )}
        </>
      )}
    </div>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 bg-ink-1 px-4 py-4 md:px-5">
      <dt className="type-label">{label}</dt>
      <dd className="type-display text-[26px] leading-none text-fg md:text-[32px]">{children}</dd>
    </div>
  );
}

function Section({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  return (
    <section className="mt-9">
      <h2 className="type-label flex items-center gap-2">
        {label === "LIVE" && <span className="h-1.5 w-1.5 rounded-full bg-fade shadow-[0_0_10px_rgb(255_46_91/0.9)]" />}
        <span className="text-fg">{label}</span>
        <Num value={count} format="int" className="text-mute" />
      </h2>
      <motion.div
        className="mt-3 grid gap-3 md:grid-cols-2"
        initial="hidden"
        animate="show"
        variants={{ show: { transition: { staggerChildren: 0.04 } } }}
      >
        {Array.isArray(children)
          ? children.map((c, i) => (
              <motion.div
                key={i}
                variants={{ hidden: { opacity: 0, y: 10 }, show: { opacity: 1, y: 0 } }}
                transition={{ type: "spring", stiffness: 420, damping: 34 }}
              >
                {c}
              </motion.div>
            ))
          : children}
      </motion.div>
    </section>
  );
}
