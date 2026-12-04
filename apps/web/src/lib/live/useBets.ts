"use client";

import { useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { BetRow, SideName } from "@/lib/types";
import { LIVE_ON, onRows } from "./realtime";
import { betKey, normalizeBet } from "./shape";

const betFilter = (slug: string | null | undefined) => (slug ? `battle_slug=eq.${slug}` : null);

/**
 * Calls `onBet` for every new bet (Realtime INSERT on `bets`) on one battle, or on all
 * battles when `slug` is null/undefined. History is not replayed.
 */
export function useBetStream(slug: string | null | undefined, onBet: (bet: BetRow) => void, enabled = true) {
  const cb = useRef(onBet);
  useEffect(() => {
    cb.current = onBet;
  });
  const filter = betFilter(slug);
  useEffect(() => {
    if (!enabled) return;
    return onRows("bets", "INSERT", filter, (row) => {
      const bet = normalizeBet(row);
      if (bet) cb.current(bet);
    });
  }, [filter, enabled]);
}

export type BetsStatus = "offline" | "loading" | "ready";

/** Latest bets (newest first) for a battle, or across all battles; kept live. */
export function useRecentBets(slug?: string | null, limit = 20): { bets: BetRow[]; status: BetsStatus } {
  const [state, setState] = useState<{ key: string; bets: BetRow[]; status: BetsStatus }>({
    key: `${slug ?? "*"}:${limit}`,
    bets: [],
    status: "loading",
  });
  const key = `${slug ?? "*"}:${limit}`;

  useBetStream(slug, (bet) =>
    setState((s) =>
      s.key !== key || s.bets.some((b) => betKey(b) === betKey(bet))
        ? s
        : { ...s, bets: [bet, ...s.bets].slice(0, limit), status: "ready" },
    ),
  );

  useEffect(() => {
    const sb = supabaseBrowser();
    if (!sb) return; // offline: derived below
    let alive = true;
    void (async () => {
      try {
        const base = sb.from("bets").select("signature, battle_slug, wallet, side, amount, created_at");
        const q = slug ? base.eq("battle_slug", slug) : base;
        const { data, error } = await q.order("created_at", { ascending: false }).limit(limit);
        if (!alive) return;
        if (error || !Array.isArray(data)) throw error;
        const got = (data as Record<string, unknown>[]).map(normalizeBet).filter((b): b is BetRow => b !== null);
        setState((s) => {
          const live = s.key === key ? s.bets : [];
          const seen = new Set(live.map(betKey));
          const bets = [...live, ...got.filter((b) => !seen.has(betKey(b)))]
            .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
            .slice(0, limit);
          return { key, bets, status: "ready" };
        });
      } catch {
        if (alive) setState({ key, bets: [], status: "offline" });
      }
    })();
    return () => {
      alive = false;
    };
  }, [key, slug, limit]);

  if (!LIVE_ON) return { bets: [], status: "offline" };
  return state.key === key ? { bets: state.bets, status: state.status } : { bets: [], status: "loading" };
}

export interface SideStake {
  side: SideName;
  ride: number;
  fade: number;
}

/**
 * Which side each wallet is on in a battle (from `positions`, then live bets): chat colors
 * names by it. A wallet on both sides counts on its bigger side.
 */
export function useBattleSides(slug: string | null): Map<string, SideStake> {
  const [state, setState] = useState<{ slug: string | null; map: Map<string, SideStake> }>({ slug, map: new Map() });

  useBetStream(
    slug,
    (bet) => {
      if (!slug || bet.battle_slug !== slug) return;
    setState((s) => {
      if (s.slug !== slug) return s;
      const map = new Map(s.map);
      const prev = map.get(bet.wallet) ?? { side: bet.side, ride: 0, fade: 0 };
      const next = { ...prev, [bet.side]: prev[bet.side] + bet.amount };
      map.set(bet.wallet, { ...next, side: next.ride >= next.fade ? "ride" : "fade" });
      return { slug, map };
    });
    },
    !!slug,
  );

  useEffect(() => {
    const sb = supabaseBrowser();
    if (!sb || !slug) return;
    let alive = true;
    void (async () => {
      try {
        const { data, error } = await sb
          .from("positions")
          .select("wallet, ride_amount, fade_amount")
          .eq("battle_slug", slug)
          .limit(1000);
        if (!alive || error || !Array.isArray(data)) return;
        const map = new Map<string, SideStake>();
        for (const r of data as Record<string, unknown>[]) {
          const ride = Number(r.ride_amount) || 0;
          const fade = Number(r.fade_amount) || 0;
          if (ride + fade <= 0) continue;
          map.set(String(r.wallet), { ride, fade, side: ride >= fade ? "ride" : "fade" });
        }
        setState({ slug, map });
      } catch {
        // no sides: names stay neutral
      }
    })();
    return () => {
      alive = false;
    };
  }, [slug]);

  return state.slug === slug ? state.map : EMPTY;
}

const EMPTY = new Map<string, SideStake>();
