"use client";

import { PublicKey } from "@solana/web3.js";
import Link from "next/link";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Avatar } from "@/components/app/Avatar";
import { GoButton } from "@/components/app/GoButton";
import { IconChevronLeft, IconCrown, IconFlame, IconX } from "@/components/app/Icons";
import { Segmented } from "@/components/app/Segmented";
import { CreateButton } from "@/components/create/CreateButton";
import { EchoButton } from "@/components/ui/EchoButton";
import { Num } from "@/components/ui/Num";
import { AddressDot } from "@/components/wallet/ConnectButton";
import { getFreshIdentityToken } from "@/lib/auth/token";
import { cn, echoColor } from "@/lib/cn";
import { usd } from "@/lib/format";
import { fx } from "@/lib/fx";
import { queryKolStats, queryUnclaimedKolBattles } from "@/lib/data/queries";
import { losses, winRatePct } from "@/lib/data/shape";
import { syncBattle, verifyKol } from "@/lib/hooks/api";
import { play } from "@/lib/hooks/sound";
import { toast } from "@/lib/hooks/useToast";
import { queryBettorStats } from "@/lib/live/stats";
import { who } from "@/lib/live/shape";
import type { BettorStatsRow } from "@/lib/live/types";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { KolStatsRow } from "@/lib/types";
import { txErrorLabel } from "@/lib/wallet/chain";
import { useFadeWallet } from "@/lib/wallet/context";
import { claimKolFeesIxs } from "@/lib/wallet/sdk";

export type RanksTab = "kols" | "degens";
type KolSort = "rate" | "volume";
type DegenSort = "pnl" | "wins" | "streak";

const TABS = [
  { id: "kols" as const, label: "KOLS" },
  { id: "degens" as const, label: "DEGENS" },
];
const KOL_SORTS = [
  { id: "rate" as const, label: "WIN RATE" },
  { id: "volume" as const, label: "VOLUME" },
];
const DEGEN_SORTS = [
  { id: "pnl" as const, label: "PNL" },
  { id: "wins" as const, label: "WINS" },
  { id: "streak" as const, label: "STREAK" },
];

/** Win-rate board needs a few settled calls before a KOL can top it. */
const MIN_SETTLED = 3;
const REFRESH_MS = 30_000;

function sortKols(list: KolStatsRow[], sort: KolSort) {
  const rate = (r: KolStatsRow) => winRatePct(r) ?? -1;
  const qualified = (r: KolStatsRow) => Number(r.settled >= MIN_SETTLED);
  return [...list].sort((a, b) =>
    sort === "volume"
      ? b.volume - a.volume || rate(b) - rate(a)
      : qualified(b) - qualified(a) || rate(b) - rate(a) || b.settled - a.settled || b.volume - a.volume,
  );
}

function sortDegens(list: BettorStatsRow[], sort: DegenSort) {
  return [...list].sort((a, b) =>
    sort === "wins"
      ? b.wins - a.wins || b.pnl - a.pnl
      : sort === "streak"
        ? b.streak - a.streak || b.pnl - a.pnl
        : b.pnl - a.pnl || b.volume - a.volume,
  );
}

export function RanksView({
  kols: initialKols,
  degens: initialDegens,
  initialTab,
}: {
  kols: KolStatsRow[];
  degens: BettorStatsRow[];
  initialTab: RanksTab;
}) {
  const w = useFadeWallet();
  const [tab, setTab] = useState<RanksTab>(initialTab);
  const [kolSort, setKolSort] = useState<KolSort>("rate");
  const [degenSort, setDegenSort] = useState<DegenSort>("pnl");
  const [kols, setKols] = useState(initialKols);
  const [degens, setDegens] = useState(initialDegens);

  // Boards refresh while the tab is visible (views have no realtime).
  const refresh = useCallback(async () => {
    const sb = supabaseBrowser();
    if (!sb) return;
    const [k, d] = await Promise.all([queryKolStats(sb), queryBettorStats(sb, { sort: "pnl", limit: 100 })]);
    if (k.length) setKols(k);
    if (d.length) setDegens(d);
  }, []);
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, REFRESH_MS);
    const onVis = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [refresh]);

  const kolRows = useMemo(() => sortKols(kols, kolSort), [kols, kolSort]);
  const degenRows = useMemo(() => sortDegens(degens, degenSort), [degens, degenSort]);

  // Canonical ranks (win rate / pnl) for rank-up celebrations.
  const myHandle = w.twitterHandle?.toLowerCase() ?? null;
  const myKolRank = useMemo(() => {
    if (!myHandle) return null;
    const i = sortKols(kols, "rate").findIndex((r) => r.handle === myHandle);
    return i < 0 ? null : i + 1;
  }, [kols, myHandle]);
  const myDegenRank = useMemo(() => {
    if (!w.address) return null;
    const i = sortDegens(degens, "pnl").findIndex((r) => r.wallet === w.address);
    return i < 0 ? null : i + 1;
  }, [degens, w.address]);
  useRankUp("kol", myHandle, myKolRank);
  useRankUp("degen", w.address, myDegenRank);

  const chooseTab = (t: RanksTab) => {
    setTab(t);
    play("swipe");
    const url = new URL(window.location.href);
    if (t === "kols") url.searchParams.delete("tab");
    else url.searchParams.set("tab", t);
    window.history.replaceState(null, "", url);
  };

  const myDegenIndex = w.address ? degenRows.findIndex((r) => r.wallet === w.address) : -1;

  return (
    <div className="mx-auto w-full max-w-[760px] px-5 pt-4 pb-10 md:px-10 md:pt-10">
      <Link
        href="/app"
        onClick={() => play("swipe")}
        className="type-label -ml-2 inline-flex h-9 items-center gap-1 rounded-full pr-3 pl-1 hover:text-fg md:hidden"
      >
        <IconChevronLeft size={18} /> LIVE
      </Link>
      <header className="mt-1 flex flex-col items-start gap-5 md:flex-row md:items-end md:justify-between">
        <EchoTitle text="RANKS" />
        <Segmented options={TABS} value={tab} onChange={chooseTab} ariaLabel="Board" />
      </header>

      <AnimatePresence mode="wait" initial={false}>
        <motion.section
          key={tab}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ type: "spring", stiffness: 460, damping: 38 }}
          className="mt-6"
          aria-label={tab === "kols" ? "KOL board" : "Degen board"}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="type-label">
              <Num value={tab === "kols" ? kolRows.length : degenRows.length} format="int" className="text-fg" />{" "}
              {tab === "kols" ? "KOLS" : "DEGENS"}
            </span>
            {tab === "kols" ? (
              <Segmented options={KOL_SORTS} value={kolSort} onChange={setKolSort} size="sm" ariaLabel="Sort" />
            ) : (
              <Segmented options={DEGEN_SORTS} value={degenSort} onChange={setDegenSort} size="sm" ariaLabel="Sort" />
            )}
          </div>

          {tab === "kols" && w.authenticated && !w.twitterHandle && (
            <button
              type="button"
              onClick={() => {
                play("click");
                w.linkTwitter();
              }}
              className="glass mt-4 flex h-12 w-full items-center gap-3 rounded-[14px] px-4 text-left hover:bg-white/[0.06]"
            >
              <IconX size={15} className="text-fg" />
              <span className="type-label flex-1 text-fg">LINK X · CLAIM YOUR FEES</span>
              <IconChevronLeft size={16} className="rotate-180 text-mute" />
            </button>
          )}

          {tab === "degens" && myDegenIndex > 6 && (
            <YouCard row={degenRows[myDegenIndex]} rank={myDegenIndex + 1} sort={degenSort} />
          )}

          <LayoutGroup id={tab}>
            {tab === "kols" ? (
              kolRows.length ? (
                <ol className="mt-3">
                  {kolRows.map((row, i) => (
                    <KolRow
                      key={row.handle}
                      row={row}
                      rank={i + 1}
                      sort={kolSort}
                      mine={!!myHandle && row.handle === myHandle}
                      onClaimed={refresh}
                    />
                  ))}
                </ol>
              ) : (
                <Empty action={<CreateButton size="lg" label="START ONE" />} />
              )
            ) : degenRows.length ? (
              <ol className="mt-3">
                {degenRows.map((row, i) => (
                  <DegenRow key={row.wallet} row={row} rank={i + 1} sort={degenSort} mine={row.wallet === w.address} />
                ))}
              </ol>
            ) : (
              <Empty action={<GoButton href="/app" tone="chrome" size="lg">FIND A BATTLE</GoButton>} />
            )}
          </LayoutGroup>
        </motion.section>
      </AnimatePresence>
    </div>
  );
}

/** Remembers your last rank per board; climbing fires sparks + the rank-up sound. */
function useRankUp(kind: "kol" | "degen", key: string | null, rank: number | null) {
  useEffect(() => {
    if (!key || rank == null) return;
    const storeKey = `fade:rank:${kind}:${key}`;
    let prev = 0;
    try {
      prev = Number(window.localStorage.getItem(storeKey)) || 0;
      window.localStorage.setItem(storeKey, String(rank));
    } catch {
      return;
    }
    if (!prev || rank >= prev) return;
    const t = window.setTimeout(() => {
      const el = document.querySelector(`[data-rank-key="${kind}:${key}"]`);
      if (el) fx.sparksAt(el, { tone: "gold", power: 3 });
      else fx.sparks({ x: window.innerWidth / 2, y: window.innerHeight * 0.3, tone: "gold", power: 3 });
      play("rankup");
      toast(`RANK UP · #${rank}`, "gold");
    }, 500);
    return () => window.clearTimeout(t);
  }, [kind, key, rank]);
}

function EchoTitle({ text }: { text: string }) {
  return (
    <h1 className="relative">
      {[3, 2, 1].map((i) => (
        <span
          key={i}
          aria-hidden
          className="type-display absolute inset-0 text-[clamp(44px,13vw,84px)] leading-[0.82] text-transparent"
          style={{ WebkitTextStroke: `1px ${echoColor(i / 3, 0.75 - i * 0.18)}`, transform: `translate(${i * 5}px, ${i * -4}px)` }}
        >
          {text}
        </span>
      ))}
      <span className="type-display relative block text-[clamp(44px,13vw,84px)] leading-[0.82] text-fg">{text}</span>
    </h1>
  );
}

function RankNum({ n }: { n: number }) {
  const top = n <= 3;
  return (
    <span className="relative flex w-9 shrink-0 flex-col items-center justify-center">
      {n === 1 && <IconCrown size={17} className="-mt-1 mb-0.5" />}
      <span className={cn("type-display relative leading-none", top ? "text-[20px] text-fg" : "text-[14px] text-dim")}>
        {top &&
          [2, 1].map((i) => (
            <span
              key={i}
              aria-hidden
              className="absolute inset-0 text-transparent"
              style={{ WebkitTextStroke: `1px ${echoColor(i / 2, 0.6 - i * 0.18)}`, transform: `translate(${i * 2.5}px, ${i * -2}px)` }}
            >
              {n}
            </span>
          ))}
        <span className="relative">{n}</span>
      </span>
    </span>
  );
}

const rowMotion = {
  layout: "position" as const,
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: { type: "spring" as const, stiffness: 420, damping: 36 },
};

function KolRow({
  row,
  rank,
  sort,
  mine,
  onClaimed,
}: {
  row: KolStatsRow;
  rank: number;
  sort: KolSort;
  mine: boolean;
  onClaimed: () => void;
}) {
  const rate = winRatePct(row);
  const l = losses(row);
  return (
    <motion.li
      {...rowMotion}
      data-rank-key={mine ? `kol:${row.handle}` : undefined}
      className={cn(
        "relative -mx-3 flex items-center gap-3 border-b border-line px-3 py-3.5",
        mine && "rounded-[16px] border-transparent bg-white/[0.035] ring-1 ring-ride/30",
      )}
    >
      <RankNum n={rank} />
      <Link href={`/k/${row.handle}`} onClick={() => play("whoosh")} className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar url={row.avatar_url} handle={row.handle} size={40} />
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            <span className="truncate text-[15px] font-semibold tracking-[-0.01em] text-fg">@{row.handle}</span>
            {mine && <span className="type-label rounded-full bg-ride/15 px-1.5 py-0.5 text-[9px] text-ride">YOU</span>}
          </span>
          <span className="num mt-0.5 flex items-center gap-1.5 overflow-hidden text-[11.5px] whitespace-nowrap text-mute">
            <span className="text-fg/80">
              {row.wins}W–{l}L
            </span>
            <span className="text-dim">·</span>
            {sort === "volume" ? (
              <span>{rate == null ? "—" : `${Math.round(rate)}%`}</span>
            ) : (
              <span>{usd(row.volume, { compact: true })} VOL</span>
            )}
          </span>
        </span>
      </Link>
      <span className="flex shrink-0 flex-col items-end gap-1">
        {sort === "volume" ? (
          <Num value={row.volume} format="usdCompact" className="type-display text-[22px] leading-none text-fg" />
        ) : rate == null ? (
          <span className="type-display text-[22px] leading-none text-dim">—</span>
        ) : (
          <span
            className={cn(
              "type-display flex items-baseline text-[24px] leading-none",
              row.settled < MIN_SETTLED ? "text-mute" : rate >= 50 ? "text-ride" : "text-fade",
            )}
          >
            <Num value={rate} format="int" />
            <span className="text-[13px]">%</span>
          </span>
        )}
        {row.unclaimed_fees > 0 &&
          (mine ? (
            <KolClaim row={row} onClaimed={onClaimed} />
          ) : (
            <span className="num text-[10.5px] text-dim">{usd(row.unclaimed_fees, { cents: true })} FEES</span>
          ))}
      </span>
    </motion.li>
  );
}

function DegenRow({ row, rank, sort, mine }: { row: BettorStatsRow; rank: number; sort: DegenSort; mine: boolean }) {
  const name = who(row.wallet, row.handle);
  return (
    <motion.li
      {...rowMotion}
      data-rank-key={mine ? `degen:${row.wallet}` : undefined}
      className={cn(
        "relative -mx-3 flex items-center gap-3 border-b border-line px-3 py-3.5",
        mine && "rounded-[16px] border-transparent bg-white/[0.035] ring-1 ring-ride/30",
      )}
    >
      <RankNum n={rank} />
      {row.handle ? <Avatar url={null} handle={row.handle} size={36} /> : <AddressDot address={row.wallet} size={36} />}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className={cn("truncate text-fg", row.handle ? "text-[15px] font-semibold" : "num text-[14px]")}>{name}</span>
          {mine && <span className="type-label rounded-full bg-ride/15 px-1.5 py-0.5 text-[9px] text-ride">YOU</span>}
        </span>
        <span className="num mt-0.5 flex items-center gap-1.5 overflow-hidden text-[11.5px] whitespace-nowrap text-mute">
          <span className="text-fg/80">{row.wins} WINS</span>
          <span className="hidden text-dim sm:inline">·</span>
          <span className="hidden sm:inline">{usd(row.volume, { compact: true })} VOL</span>
          {row.streak > 1 && sort !== "streak" && (
            <>
              <span className="text-dim">·</span>
              <span className="flex items-center gap-0.5 text-fg">
                <IconFlame size={12} />
                {row.streak}
              </span>
            </>
          )}
        </span>
      </span>
      <span className="shrink-0">
        {sort === "pnl" ? (
          <span className={cn("type-display flex items-baseline text-[20px] leading-none", row.pnl > 0 ? "text-ride" : row.pnl < 0 ? "text-fade" : "text-mute")}>
            {row.pnl > 0 && "+"}
            <Num value={row.pnl} format="usd" />
          </span>
        ) : sort === "wins" ? (
          <Num value={row.wins} format="int" className="type-display text-[22px] leading-none text-fg" />
        ) : (
          <span className="flex items-center gap-1">
            {row.streak > 0 && <IconFlame size={18} />}
            <Num value={row.streak} format="int" className={cn("type-display text-[22px] leading-none", row.streak > 0 ? "text-fg" : "text-dim")} />
          </span>
        )}
      </span>
    </motion.li>
  );
}

/** Your degen line pinned on top when you're below the fold. */
function YouCard({ row, rank, sort }: { row: BettorStatsRow; rank: number; sort: DegenSort }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass mt-4 flex h-14 items-center gap-3 rounded-[16px] px-4"
    >
      <span className="type-label text-ride">YOU</span>
      <span className="type-display text-[18px] text-fg">#{rank}</span>
      <span className="ml-auto flex items-center gap-3">
        {sort === "streak" ? (
          <span className="flex items-center gap-1">
            <IconFlame size={14} />
            <Num value={row.streak} format="int" className="text-[15px] text-fg" />
          </span>
        ) : sort === "wins" ? (
          <span className="num text-[15px] text-fg">{row.wins} WINS</span>
        ) : (
          <span className={cn("num flex text-[15px]", row.pnl >= 0 ? "text-ride" : "text-fade")}>
            {row.pnl > 0 && "+"}
            <Num value={row.pnl} format="usd" />
          </span>
        )}
      </span>
    </motion.div>
  );
}

/** CLAIM $X for the KOL's own row: prove the X handle, then claim every battle's fee. */
function KolClaim({ row, onClaimed }: { row: KolStatsRow; onClaimed: () => void }) {
  const w = useFadeWallet();
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);

  const claim = async () => {
    if (busy) return;
    if (!w.authenticated || !w.address) {
      w.login();
      return;
    }
    setBusy(true);
    try {
      const token = await getFreshIdentityToken();
      if (!token) {
        toast("LOG IN AGAIN");
        await w.logout();
        w.login();
        return;
      }
      const verified = await verifyKol(token, w.address);
      if (!verified.ok) {
        toast(verified.status === 403 || verified.status === 401 ? "X HANDLE NOT LINKED" : "VERIFY FAILED", "fade");
        return;
      }
      const assigned = new Set(verified.json?.assigned ?? []);
      const sb = supabaseBrowser();
      if (!sb) {
        toast("RANKS OFFLINE", "fade");
        return;
      }
      const list = await queryUnclaimedKolBattles(sb, row.handle);
      const mine = list.filter((b) => b.kol_wallet === w.address || assigned.has(b.slug));
      if (!mine.length) {
        toast("NOTHING TO CLAIM");
        onClaimed();
        return;
      }
      const me = new PublicKey(w.address);
      let total = 0;
      for (let i = 0; i < mine.length; i += 4) {
        const chunk = mine.slice(i, i + 4);
        const ixs = await claimKolFeesIxs({ slugs: chunk.map((b) => b.slug), wallet: me });
        await w.sendIxs(ixs);
        total += chunk.reduce((s, b) => s + b.kol_fee, 0);
        void Promise.all(chunk.map((b) => syncBattle(b.slug, w.address)));
      }
      play("win");
      fx.sparksAt(ref.current, { tone: "gold", power: 3 });
      toast(`CLAIMED ${usd(total, { cents: true })}`, "gold");
      onClaimed();
    } catch (e) {
      toast(txErrorLabel(e), "fade");
    } finally {
      setBusy(false);
    }
  };

  return (
    <span ref={ref}>
      <EchoButton tone="gold" size="sm" className="h-8! px-3! text-[11px]!" onClick={() => void claim()} aria-busy={busy}>
        {busy ? "CLAIMING" : (
          <>
            CLAIM <Num value={row.unclaimed_fees} format="usdCents" />
          </>
        )}
      </EchoButton>
    </span>
  );
}

function Empty({ action }: { action: React.ReactNode }) {
  return <div className="flex flex-col items-center py-20">{action}</div>;
}
