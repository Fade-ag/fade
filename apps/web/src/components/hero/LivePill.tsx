"use client";

import { useEffect, useState } from "react";
import { Num } from "@/components/ui/Num";
import { cn } from "@/lib/cn";
import type { GlobalStats } from "@/lib/types";

/** Live counter from /api/stats. Real numbers only: until they exist it just says where we run. */
export function LivePill({ className }: { className?: string }) {
  const [stats, setStats] = useState<GlobalStats | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    let id: ReturnType<typeof setInterval> | undefined;
    const load = () =>
      fetch("/api/stats", { signal: ctrl.signal, headers: { accept: "application/json" } })
        .then((r) => (r.ok && r.headers.get("content-type")?.includes("json") ? r.json() : null))
        .then((d: Partial<GlobalStats> | null) => {
          if (d && typeof d.liveCount === "number" && typeof d.totalVolume === "number") setStats(d as GlobalStats);
          else clearInterval(id); // no stats service yet: stop asking
        })
        .catch(() => clearInterval(id));
    load();
    id = setInterval(load, 20_000);
    return () => {
      clearInterval(id);
      ctrl.abort();
    };
  }, []);

  const live = !!stats && (stats.liveCount > 0 || stats.totalVolume > 0);

  return (
    <div className={cn("glass flex h-8 items-center gap-2.5 rounded-full pl-3 pr-3.5", className)}>
      <span className="relative flex size-1.5">
        <span className="absolute inset-0 animate-[ping_1.8s_cubic-bezier(0,0,0.2,1)_infinite] rounded-full bg-ride" />
        <span className="relative size-1.5 rounded-full bg-ride shadow-[0_0_10px_rgb(184_255_44/0.9)]" />
      </span>
      {live && stats ? (
        <span className="type-label flex items-center gap-2 text-fg">
          <span>
            <Num value={stats.liveCount} format="int" /> LIVE
          </span>
          <span className="text-dim">/</span>
          <span>
            <Num value={stats.totalVolume} format="usdCompact" /> VOL
          </span>
        </span>
      ) : (
        <span className="type-label flex items-center gap-2 text-fg">
          SOLANA <span className="text-dim">/</span> DEVNET
        </span>
      )}
    </div>
  );
}
