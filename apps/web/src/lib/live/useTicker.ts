"use client";

import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { Asset, DirectionName, SideName } from "@/lib/types";
import { houseWallets } from "./house";
import { LIVE_ON, onRows } from "./realtime";
import { normalizeBet } from "./shape";

/** Global tape for <LiveTicker />: newest bets and settlements across every battle. */

export interface BattleMeta {
  slug: string;
  asset: Asset;
  kol: string | null;
  direction: DirectionName;
  target: number;
}

export type TickerItem =
  | { kind: "bet"; id: string; at: number; slug: string; wallet: string; side: SideName; amount: number; meta: BattleMeta | null }
  | { kind: "settle"; id: string; at: number; slug: string; outcome: SideName | null; void: boolean; pot: number; meta: BattleMeta };

const KEEP = 24;
const META_COLS = "slug, asset, kol_handle, direction, target_price";
const metaCache = new Map<string, BattleMeta>();

function toMeta(r: Record<string, unknown>): BattleMeta | null {
  const slug = String(r.slug ?? "");
  const asset = String(r.asset ?? "") as Asset;
  const direction = r.direction === "below" ? "below" : r.direction === "above" ? "above" : null;
  if (!slug || !asset || !direction) return null;
  return {
    slug,
    asset,
    kol: r.kol_handle ? String(r.kol_handle).replace(/^@/, "").toLowerCase() : null,
    direction,
    target: Number(r.target_price) || 0,
  };
}

async function metaFor(slug: string): Promise<BattleMeta | null> {
  const hit = metaCache.get(slug);
  if (hit) return hit;
  const sb = supabaseBrowser();
  if (!sb) return null;
  try {
    const { data } = await sb.from("battles").select(META_COLS).eq("slug", slug).maybeSingle();
    const meta = data ? toMeta(data as Record<string, unknown>) : null;
    if (meta) metaCache.set(slug, meta);
    return meta;
  } catch {
    return null;
  }
}

function settleItem(r: Record<string, unknown>): TickerItem | null {
  const status = String(r.status ?? "");
  if (status !== "settled" && status !== "void") return null;
  const meta = toMeta(r);
  if (!meta) return null;
  metaCache.set(meta.slug, meta);
  const at = Date.parse(String(r.settled_at ?? r.updated_at ?? "")) || Date.now();
  return {
    kind: "settle",
    id: `s:${meta.slug}`,
    at,
    slug: meta.slug,
    outcome: r.outcome === "ride" || r.outcome === "fade" ? r.outcome : null,
    void: status === "void",
    pot: (Number(r.ride_pool) || 0) + (Number(r.fade_pool) || 0),
    meta,
  };
}

function mergeItems(list: TickerItem[], add: TickerItem[]) {
  const map = new Map(list.map((i) => [i.id, i]));
  for (const i of add) if (!map.has(i.id)) map.set(i.id, i);
  return [...map.values()].sort((a, b) => b.at - a.at).slice(0, KEEP);
}

const OFFLINE: { items: TickerItem[]; status: "offline" } = { items: [], status: "offline" };

export function useTicker(): { items: TickerItem[]; status: "offline" | "loading" | "ready" } {
  const [state, setState] = useState<{ items: TickerItem[]; status: "offline" | "loading" | "ready" }>({
    items: [],
    status: "loading",
  });

  useEffect(() => {
    const sb = supabaseBrowser();
    if (!sb) return; // offline: derived below
    let alive = true;
    const add = (items: TickerItem[]) => {
      if (alive && items.length) setState((s) => ({ items: mergeItems(s.items, items), status: "ready" }));
    };

    const offBets = onRows("bets", "INSERT", null, (row) => {
      const bet = normalizeBet(row);
      if (!bet) return;
      void Promise.all([houseWallets(), metaFor(bet.battle_slug)]).then(([house, meta]) => {
        if (house.has(bet.wallet)) return; // the house seeding a 1H BLITZ pot isn't a player's bet
        add([
          {
            kind: "bet",
            id: `b:${bet.signature}:${bet.battle_slug}:${bet.wallet}`,
            at: Date.parse(bet.created_at) || Date.now(),
            slug: bet.battle_slug,
            wallet: bet.wallet,
            side: bet.side,
            amount: bet.amount,
            meta,
          },
        ]);
      });
    });
    const offSettles = onRows("battles", "UPDATE", "status=in.(settled,void)", (row) => {
      const item = settleItem(row);
      if (item) add([item]);
    });

    void (async () => {
      try {
        const [bets, settled, house] = await Promise.all([
          sb
            .from("bets")
            .select(`signature, battle_slug, wallet, side, amount, created_at, battles(${META_COLS})`)
            .order("created_at", { ascending: false })
            .limit(16),
          sb
            .from("battles")
            .select(`${META_COLS}, status, outcome, ride_pool, fade_pool, settled_at, updated_at`)
            .in("status", ["settled", "void"])
            .order("settled_at", { ascending: false, nullsFirst: false })
            .limit(8),
          houseWallets(),
        ]);
        if (!alive) return;
        if (bets.error && settled.error) throw bets.error;
        const items: TickerItem[] = [];
        for (const r of (bets.data ?? []) as Record<string, unknown>[]) {
          const bet = normalizeBet(r);
          if (!bet || house.has(bet.wallet)) continue;
          const joined = r.battles && typeof r.battles === "object" ? toMeta(r.battles as Record<string, unknown>) : null;
          if (joined) metaCache.set(joined.slug, joined);
          items.push({
            kind: "bet",
            id: `b:${bet.signature}:${bet.battle_slug}:${bet.wallet}`,
            at: Date.parse(bet.created_at) || 0,
            slug: bet.battle_slug,
            wallet: bet.wallet,
            side: bet.side,
            amount: bet.amount,
            meta: joined,
          });
        }
        for (const r of (settled.data ?? []) as Record<string, unknown>[]) {
          const item = settleItem(r);
          if (item) items.push(item);
        }
        setState((s) => ({ items: mergeItems(s.items, items), status: "ready" }));
      } catch {
        if (alive) setState((s) => (s.items.length ? s : { items: [], status: "offline" }));
      }
    })();

    return () => {
      alive = false;
      offBets();
      offSettles();
    };
  }, []);

  return LIVE_ON ? state : OFFLINE;
}
