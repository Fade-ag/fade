"use client";

import { motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { shortAddr, usd } from "@/lib/format";
import type { BetRow, SideName } from "@/lib/types";

type Item = { key: string; wallet: string; side: SideName; amount: number; asset: string | null };
type Row = BetRow & { battles?: { asset: string } | { asset: string }[] | null };

const MAX = 18;

function toItem(b: Row, assets: Map<string, string>): Item {
  const embedded = Array.isArray(b.battles) ? b.battles[0] : b.battles;
  const asset = embedded?.asset ?? assets.get(b.battle_slug) ?? null;
  if (embedded?.asset) assets.set(b.battle_slug, embedded.asset);
  return { key: `${b.signature}:${b.wallet}`, wallet: b.wallet, side: b.side, amount: Number(b.amount), asset };
}

/** Ticker of real bets (Supabase + Realtime). Renders nothing until there is data. */
export function LiveStrip({ className }: { className?: string }) {
  const [items, setItems] = useState<Item[]>([]);
  const still = useReducedMotion();

  useEffect(() => {
    let alive = true;
    let stop = () => {};
    // supabase-js loads after first paint; the landing ships without it.
    import("@/lib/supabase/client").then(({ supabaseBrowser }) => {
      const sb = supabaseBrowser();
      if (!sb || !alive) return;
      const assets = new Map<string, string>();
      sb.from("bets")
        .select("signature, battle_slug, wallet, side, amount, created_at, battles(asset)")
        .order("created_at", { ascending: false })
        .limit(MAX)
        .then(({ data }) => {
          if (alive && data) setItems((data as Row[]).map((b) => toItem(b, assets)));
        });
      const channel = sb
        .channel("landing-bets")
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "bets" }, (p) => {
          const item = toItem(p.new as Row, assets);
          setItems((xs) => [item, ...xs.filter((x) => x.key !== item.key)].slice(0, MAX));
        })
        .subscribe();
      stop = () => void sb.removeChannel(channel);
    });
    return () => {
      alive = false;
      stop();
    };
  }, []);

  if (!items.length) return null;

  const row = (copy: number) =>
    items.map((it) => (
      <span key={`${copy}:${it.key}`} className="flex shrink-0 items-center gap-2 pr-8">
        <span className="num text-[11px] text-mute">{shortAddr(it.wallet, 3).toUpperCase()}</span>
        <span className={cn("type-label", it.side === "ride" ? "text-ride" : "text-fade")}>
          {it.side === "ride" ? "RODE" : "FADED"}
        </span>
        <span className="num text-[11px] text-fg">{usd(it.amount)}</span>
        {it.asset && <span className="num text-[11px] text-dim">{it.asset}</span>}
      </span>
    ));

  return (
    <motion.div
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn("flex h-8 items-center overflow-hidden border-b border-line bg-ink/55 backdrop-blur-md", className)}
    >
      <span className="z-10 flex h-full shrink-0 items-center gap-2 bg-ink/80 pl-5 pr-4 md:pl-10">
        <span className="size-1.5 rounded-full bg-fade shadow-[0_0_10px_rgb(255_46_91/0.9)]" />
        <span className="type-label text-fg">LIVE</span>
      </span>
      <div className="min-w-0 flex-1 overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_4%,#000_92%,transparent)]">
        <motion.div
          className="flex w-max"
          animate={still ? undefined : { x: ["0%", "-50%"] }}
          transition={{ duration: Math.max(18, items.length * 3.2), ease: "linear", repeat: Infinity }}
        >
          {row(0)}
          {row(1)}
        </motion.div>
      </div>
    </motion.div>
  );
}
