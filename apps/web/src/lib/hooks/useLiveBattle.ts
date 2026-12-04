"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { normalizeBattle } from "@/lib/data/shape";
import { queryBattles } from "@/lib/data/queries";
import type { FeedFilter } from "@/lib/data/shape";
import type { BattleRow } from "@/lib/types";

/** Keep the newer of two copies of a battle row (realtime and /api/sync can race). */
export function newer(a: BattleRow, b: BattleRow) {
  const ta = Date.parse(a.updated_at || "") || 0;
  const tb = Date.parse(b.updated_at || "") || 0;
  return tb >= ta ? b : a;
}

/** One battle, kept live by Supabase realtime. `accept` merges rows from /api/sync. */
export function useLiveBattle(initial: BattleRow) {
  const [battle, setBattle] = useState(initial);
  const slug = initial.slug;

  // A fresh server render (router.refresh / navigation) wins if newer.
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    setBattle((b) => (b.slug === initial.slug ? newer(b, initial) : initial));
  }

  useEffect(() => {
    const sb = supabaseBrowser();
    if (!sb) return;
    const channel = sb
      .channel(`battle:${slug}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "battles", filter: `slug=eq.${slug}` },
        (payload) => setBattle((b) => newer(b, normalizeBattle(payload.new as Record<string, unknown>))),
      )
      .subscribe();
    return () => {
      void sb.removeChannel(channel);
    };
  }, [slug]);

  const accept = useCallback((row: BattleRow | null | undefined) => {
    if (row && row.slug === slug) setBattle((b) => newer(b, row));
  }, [slug]);

  return [battle, accept] as const;
}

/**
 * Feed list for a filter: server-provided first page, client refetch on filter change,
 * realtime updates in place (no reordering under the thumb). New battles are counted,
 * not inserted, until the user asks for them.
 */
export function useLiveBattles(initial: BattleRow[], initialFilter: FeedFilter, limit = 30) {
  const [filter, setFilter] = useState(initialFilter);
  const [list, setList] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [fresh, setFresh] = useState(0);
  const req = useRef(0);

  const load = useCallback(
    async (f: FeedFilter) => {
      const sb = supabaseBrowser();
      if (!sb) return;
      const id = ++req.current;
      setLoading(true);
      const rows = await queryBattles(sb, f, limit, new Date().toISOString());
      if (id !== req.current) return;
      setList(rows);
      setFresh(0);
      setLoading(false);
    },
    [limit],
  );

  const choose = useCallback(
    (f: FeedFilter) => {
      setFilter(f);
      void load(f);
    },
    [load],
  );

  useEffect(() => {
    const sb = supabaseBrowser();
    if (!sb) return;
    const channel = sb
      .channel("battles:feed")
      .on("postgres_changes", { event: "*", schema: "public", table: "battles" }, (payload) => {
        if (payload.eventType === "INSERT") {
          setFresh((n) => n + 1);
          return;
        }
        if (payload.eventType !== "UPDATE") return;
        const row = normalizeBattle(payload.new as Record<string, unknown>);
        setList((l) => (l.some((b) => b.slug === row.slug) ? l.map((b) => (b.slug === row.slug ? newer(b, row) : b)) : l));
      })
      .subscribe();
    return () => {
      void sb.removeChannel(channel);
    };
  }, []);

  /** Merge a row from /api/sync (or an optimistic echo) into the list. */
  const accept = useCallback((row: BattleRow | null | undefined) => {
    if (!row) return;
    setList((l) => l.map((b) => (b.slug === row.slug ? newer(b, row) : b)));
  }, []);

  return { filter, choose, list, loading, fresh, accept, reload: () => load(filter) };
}
