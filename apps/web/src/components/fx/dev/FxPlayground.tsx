"use client";

import { useEffect, useState, type ReactNode } from "react";
import { FxLayer } from "@/components/fx/FxLayer";
import { PriceChart } from "@/components/fx/PriceChart";
import { ReelStack } from "@/components/fx/ReelStack";
import { cn } from "@/lib/cn";
import { countdown, price as fmtPrice } from "@/lib/format";
import { fx, useTimeScale, type FxPower, type FxTone } from "@/lib/fx";
import { getPriceSeries, subscribePriceSeries, usePriceSeries, type PricePoint } from "@/lib/fx/price";
import { sfx, useSfx, type SfxName } from "@/lib/sfx";
import type { Asset, DirectionName, SideName, StatusName } from "@/lib/types";

/**
 * Dev-only FX lab (/dev/fx). Prices are real (/api/price); battles here are local
 * what-ifs: a target near the live price and a timer you control.
 */

interface DemoBattle {
  asset: Asset;
  target: number;
  direction: DirectionName;
  created: number;
  close: number;
  expiry: number;
  status: StatusName;
  outcome: SideName | null;
  settlePrice: number | null;
}

const STEP: Record<Asset, number> = { BTC: 10, ETH: 1, SOL: 0.05, HYPE: 0.02, DOGE: 0.00005 };
const ASSETS: Asset[] = ["BTC", "ETH", "SOL", "HYPE", "DOGE"];
const SOUNDS: SfxName[] = ["click", "chip", "swipe", "tick", "pop", "countdown", "heartbeat", "whoosh", "bigbet", "rankup", "win", "rekt"];

const round = (p: number, step: number) => Math.round(p / step) * step;

function makeBattle(asset: Asset, livePrice: number, secsLeft: number, totalSecs: number, direction: DirectionName = "above"): DemoBattle {
  const now = Date.now() / 1000;
  const expiry = now + secsLeft;
  const created = expiry - totalSecs;
  return {
    asset,
    target: round(livePrice, STEP[asset]),
    direction,
    created,
    close: created + totalSecs * 0.8,
    expiry,
    status: "open",
    outcome: null,
    settlePrice: null,
  };
}

function priceAt(points: PricePoint[], t: number): number | null {
  let ans: number | null = null;
  for (const [pt, p] of points) {
    if (pt > t) break;
    ans = p;
  }
  return ans;
}

/** Simulated keeper: settles the demo with the real price at expiry, 1.5s after it. */
function useDemoSettle(b: DemoBattle | null, set: (b: DemoBattle) => void, celebrate: boolean) {
  useEffect(() => {
    if (!b || b.status !== "open") return;
    const ms = (b.expiry + 1.5) * 1000 - Date.now();
    const t = window.setTimeout(
      () => {
        const s = getPriceSeries(b.asset);
        const p = priceAt(s.points, b.expiry) ?? s.last?.price ?? null;
        if (p == null) return;
        const outcome: SideName | null = p === b.target ? null : (p > b.target) === (b.direction === "above") ? "ride" : "fade";
        set({ ...b, status: outcome ? "settled" : "void", outcome, settlePrice: p });
        if (celebrate) {
          fx.shake(3);
          fx.flash(outcome === "fade" ? "fade" : outcome === "ride" ? "ride" : "gold");
          fx.sparks({ x: window.innerWidth / 2, y: window.innerHeight * 0.45, power: 3, tone: "gold" });
          if (outcome === "ride") sfx.win();
          else sfx.rekt();
        }
      },
      Math.max(0, ms),
    );
    return () => window.clearTimeout(t);
  }, [b, set, celebrate]);
}

/** Builds the demo battle from the first real price (inside a store callback, not render). */
function useDemoBattle(asset: Asset, secsLeft: number, totalSecs: number) {
  const [battle, setBattle] = useState<DemoBattle | null>(null);
  useEffect(
    () =>
      subscribePriceSeries(() => {
        const p = getPriceSeries(asset).last?.price;
        if (p != null) setBattle((b) => b ?? makeBattle(asset, p, secsLeft, totalSecs));
      }),
    [asset, secsLeft, totalSecs],
  );
  return [battle, setBattle] as const;
}

/** Wall clock for the demo headers (0 until the first tick, so render stays pure). */
function useClock(ms = 250) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, ms);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, [ms]);
  return now;
}

export function FxPlayground() {
  const [tab, setTab] = useState<"lab" | "finale" | "reels">("lab");
  const { on, toggle } = useSfx();

  useEffect(() => {
    (window as unknown as { __fx?: typeof fx }).__fx = fx;
  }, []);

  return (
    <div data-fx-shake className="relative min-h-dvh bg-ink">
      <FxLayer />
      <header className="sticky top-0 z-40 flex h-[52px] items-center gap-2 border-b border-line bg-ink/85 px-3 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <span className="type-display mr-1 text-[13px] tracking-[0.04em] text-fg">FX LAB</span>
        <div className="flex flex-1 items-center gap-1">
          {(["lab", "finale", "reels"] as const).map((t) => (
            <button
              key={t}
              type="button"
              data-tab={t}
              onClick={() => {
                sfx.click();
                setTab(t);
              }}
              className={cn(
                "type-label h-8 rounded-full px-3 transition-colors",
                tab === t ? "bg-white/10 text-fg" : "text-mute hover:text-fg",
              )}
            >
              {t}
            </button>
          ))}
        </div>
        <button type="button" onClick={toggle} className="type-label h-8 rounded-full px-3 text-mute hover:text-fg">
          {on ? "SOUND ON" : "MUTED"}
        </button>
      </header>
      <WarmFeeds />
      {tab === "lab" && <Lab />}
      {tab === "finale" && <FinaleView />}
      {tab === "reels" && <ReelsView />}
    </div>
  );
}

/** Keep all five feeds ticking for the whole session (one /api/price request covers them). */
function WarmFeeds() {
  usePriceSeries("BTC", null);
  usePriceSeries("ETH", null);
  usePriceSeries("SOL", null);
  usePriceSeries("HYPE", null);
  usePriceSeries("DOGE", null);
  return null;
}

// ------------------------------------------------------------------ lab

function Lab() {
  const series = usePriceSeries("BTC", null);
  const [battle, setBattle] = useDemoBattle("BTC", 3600, 4 * 3600);
  const live = series.last?.price ?? null;
  const now = useClock();
  const scale = useTimeScale();
  useDemoSettle(battle, setBattle, true);

  const restart = (secs: number) => {
    const p = getPriceSeries("BTC").last?.price;
    if (p != null) setBattle(makeBattle("BTC", p, secs, secs > 600 ? 4 * 3600 : 3600));
  };

  return (
    <main className="mx-auto flex w-full max-w-[560px] flex-col gap-4 px-3 pt-3 pb-16">
      <section className="glass overflow-hidden rounded-card">
        <BattleHead battle={battle} live={live} now={now} />
        {battle ? (
          <PriceChart
            asset={battle.asset}
            target={battle.target}
            direction={battle.direction}
            createdAt={battle.created}
            closeAt={battle.close}
            expiryAt={battle.expiry}
            status={battle.status}
            outcome={battle.outcome}
            settlePrice={battle.settlePrice}
            variant="full"
            className="h-[280px] w-full"
          />
        ) : (
          <div className="h-[280px]" />
        )}
        <div className="flex gap-2 border-t border-line p-3">
          <Btn onClick={() => restart(14)}>FINALE</Btn>
          <Btn onClick={() => restart(75)}>LAST MINUTE</Btn>
          <Btn onClick={() => restart(3600)}>RESET</Btn>
        </div>
      </section>

      <Panel label="SPARKS">
        {([1, 2, 3] as FxPower[]).map((p) => (
          <div key={p} className="flex gap-2">
            {(["gold", "ride", "fade"] as FxTone[]).map((tone) => (
              <Btn key={tone} tone={tone} onClick={(el) => fx.sparksAt(el, { power: p, tone })}>
                {`${tone} ${p}`}
              </Btn>
            ))}
          </div>
        ))}
      </Panel>

      <Panel label="SHAKE · FLASH · SLOW-MO">
        <div className="flex gap-2">
          {([1, 2, 3] as FxPower[]).map((p) => (
            <Btn key={p} onClick={() => fx.shake(p)}>{`SHAKE ${p}`}</Btn>
          ))}
        </div>
        <div className="flex gap-2">
          {(["gold", "ride", "fade"] as FxTone[]).map((tone) => (
            <Btn key={tone} tone={tone} onClick={() => fx.flash(tone)}>{`FLASH ${tone}`}</Btn>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Btn onClick={() => fx.slowmo(scale === 1)}>{scale === 1 ? "SLOW-MO ON" : "SLOW-MO OFF"}</Btn>
          <span className="num text-[12px] text-mute">{`${scale}x`}</span>
        </div>
      </Panel>

      <Panel label="SOUND">
        <div className="grid grid-cols-3 gap-2">
          {SOUNDS.map((s) => (
            <Btn key={s} onClick={() => (sfx[s] as () => void)()}>
              {s}
            </Btn>
          ))}
        </div>
      </Panel>
    </main>
  );
}

function BattleHead({ battle, live, now }: { battle: DemoBattle | null; live: number | null; now: number }) {
  const left = battle && now ? battle.expiry - now / 1000 : null;
  const urgent = left != null && left <= 60 && battle?.status === "open";
  return (
    <div className="flex items-end justify-between gap-3 px-4 pt-4 pb-2">
      <div className="min-w-0">
        <div className="type-label">{battle ? `${battle.asset} ${battle.direction === "above" ? ">" : "<"} TARGET` : "BTC"}</div>
        <div className="type-display mt-1.5 text-[26px] leading-none text-fg">{battle ? fmtPrice(battle.target) : "—"}</div>
      </div>
      <div className="flex flex-col items-end gap-1.5">
        <span className={cn("type-label", urgent && "text-fade")}>
          {battle?.status === "settled" ? (battle.outcome === "ride" ? "PRINTED" : "GOT REKT") : battle?.status === "void" ? "VOID" : "ENDS IN"}
        </span>
        <span className={cn("num text-[20px] leading-none", urgent ? "text-fade" : "text-fg")}>
          {left != null && battle?.status === "open"
            ? countdown(Math.ceil(Math.max(0, left)))
            : battle?.settlePrice != null
              ? fmtPrice(battle.settlePrice)
              : live != null
                ? fmtPrice(live)
                : "—"}
        </span>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ finale (direction shot)

function FinaleView() {
  const series = usePriceSeries("BTC", null);
  const [battle, setBattle] = useDemoBattle("BTC", 13, 3600);
  const live = series.last?.price ?? null;
  const now = useClock();
  useDemoSettle(battle, setBattle, true);

  return (
    <main data-view="finale" className="mx-auto flex h-[calc(100dvh-52px)] w-full max-w-[560px] flex-col px-3 pt-3 pb-3">
      <BattleHead battle={battle} live={live} now={now} />
      <div className="relative mt-1 min-h-0 flex-1 overflow-hidden rounded-card bg-ink-1/60 ring-1 ring-line">
        {battle && (
          <PriceChart
            asset={battle.asset}
            target={battle.target}
            direction={battle.direction}
            createdAt={battle.created}
            closeAt={battle.close}
            expiryAt={battle.expiry}
            status={battle.status}
            outcome={battle.outcome}
            settlePrice={battle.settlePrice}
            variant="full"
            className="absolute inset-0 h-full w-full"
          />
        )}
      </div>
      <div className="mt-3 flex gap-2">
        <Btn
          onClick={() => {
            const p = getPriceSeries("BTC").last?.price;
            if (p != null) setBattle(makeBattle("BTC", p, 13, 3600));
          }}
        >
          RUN FINALE
        </Btn>
      </div>
    </main>
  );
}

// ------------------------------------------------------------------ reels

function ReelsView() {
  const [battles, setBattles] = useState<Partial<Record<Asset, DemoBattle>>>({});
  // Battles are built from each feed's first real price (feeds kept warm by WarmFeeds).
  useEffect(
    () =>
      subscribePriceSeries(() => {
        setBattles((cur) => {
          let next = cur;
          ASSETS.forEach((a, i) => {
            const p = getPriceSeries(a).last?.price;
            if (cur[a] || p == null) return;
            const secs = [1800, 420, 3300, 900, 2400][i];
            const total = [3600, 3600, 4 * 3600, 3600, 12 * 3600][i];
            next = { ...next, [a]: makeBattle(a, p, secs, total, i % 2 ? "below" : "above") };
          });
          return next;
        });
      }),
    [],
  );

  const items = ASSETS.filter((a) => battles[a]).map((a) => battles[a] as DemoBattle);
  if (items.length === 0) return <div data-view="reels" className="h-[calc(100dvh-52px)]" />;

  return (
    <div data-view="reels" className="h-[calc(100dvh-52px)]">
      <ReelStack
        items={items}
        getKey={(b) => b.asset}
        render={(b, { active }) => <DemoReel battle={b} active={active} />}
      />
    </div>
  );
}

function DemoReel({ battle, active }: { battle: DemoBattle; active: boolean }) {
  const live = usePriceSeries(battle.asset, null).last?.price ?? null;
  const now = useClock(active ? 250 : 1000);
  const left = now ? battle.expiry - now / 1000 : null;
  const lead = live == null ? null : (live > battle.target) === (battle.direction === "above") ? "ride" : "fade";
  return (
    <article className="relative flex h-full flex-col px-3 pt-4 pb-4">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 transition-opacity duration-700"
        style={{
          background:
            lead === "fade"
              ? "radial-gradient(90% 60% at 50% 100%, rgb(255 46 91 / 0.16), transparent 70%)"
              : "radial-gradient(90% 60% at 50% 100%, rgb(184 255 44 / 0.13), transparent 70%)",
        }}
      />
      <div className="relative flex items-start justify-between gap-3">
        <div>
          <div className="type-label">{`${battle.asset} ${battle.direction === "above" ? ">" : "<"} TARGET`}</div>
          <div className="type-display mt-2 text-[clamp(30px,9vw,40px)] leading-none text-fg">{fmtPrice(battle.target)}</div>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <span className="type-label">ENDS IN</span>
          <span className="num text-[20px] leading-none text-fg">{left != null ? countdown(Math.ceil(Math.max(0, left))) : "—"}</span>
        </div>
      </div>
      <div className="relative mt-3 flex items-baseline gap-2">
        <span className="type-label">PRICE</span>
        <span className={cn("num text-[18px]", lead === "ride" ? "text-ride" : lead === "fade" ? "text-fade" : "text-fg")}>
          {live != null ? fmtPrice(live) : "—"}
        </span>
      </div>
      <div className="relative mt-3 min-h-0 flex-1 overflow-hidden rounded-card bg-ink-1/60 ring-1 ring-line">
        <PriceChart
          asset={battle.asset}
          target={battle.target}
          direction={battle.direction}
          createdAt={battle.created}
          closeAt={battle.close}
          expiryAt={battle.expiry}
          status={battle.status}
          variant="card"
          className="absolute inset-0 h-full w-full"
        />
      </div>
      <div className="relative mt-3 grid grid-cols-2 gap-2">
        <div className="type-display flex h-14 items-center justify-center rounded-[16px] bg-ride text-[16px] text-ink">RIDE</div>
        <div className="type-display flex h-14 items-center justify-center rounded-[16px] bg-fade text-[16px] text-white">FADE</div>
      </div>
    </article>
  );
}

// ------------------------------------------------------------------ bits

function Panel({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="glass flex flex-col gap-2.5 rounded-card p-3">
      <span className="type-label">{label}</span>
      {children}
    </section>
  );
}

function Btn({
  children,
  onClick,
  tone,
}: {
  children: ReactNode;
  onClick: (el: HTMLButtonElement) => void;
  tone?: FxTone;
}) {
  return (
    <button
      type="button"
      onClick={(e) => onClick(e.currentTarget)}
      className={cn(
        "type-label h-10 flex-1 rounded-[12px] border px-3 text-[10.5px] transition-colors active:scale-[0.97]",
        tone === "gold"
          ? "border-gold/30 text-gold hover:bg-gold/10"
          : tone === "ride"
            ? "border-ride/30 text-ride hover:bg-ride/10"
            : tone === "fade"
              ? "border-fade/30 text-fade hover:bg-fade/10"
              : "border-line-2 text-fg hover:bg-white/5",
      )}
    >
      {children}
    </button>
  );
}
