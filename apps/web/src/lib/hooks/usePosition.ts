"use client";

import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { queryPosition } from "@/lib/data/queries";
import type { PositionRow } from "@/lib/types";

/** The connected wallet's stake in one battle (Supabase `positions`, refreshed after each sync). */
export function usePosition(slug: string, wallet: string | null) {
  const [position, setPosition] = useState<PositionRow | null>(null);

  const refresh = useCallback(async () => {
    const sb = supabaseBrowser();
    if (!sb || !wallet) return;
    const row = await queryPosition(sb, slug, wallet);
    setPosition(row);
  }, [slug, wallet]);

  useEffect(() => {
    setPosition(null);
    void refresh();
  }, [refresh]);

  /** Optimistic: add a just-confirmed bet before the indexer catches up. */
  const addStake = useCallback(
    (side: "ride" | "fade", amount: number) => {
      if (!wallet) return;
      setPosition((p) => {
        const base: PositionRow = p ?? { battle_slug: slug, wallet, ride_amount: 0, fade_amount: 0, claimed: false };
        return side === "ride"
          ? { ...base, ride_amount: base.ride_amount + amount }
          : { ...base, fade_amount: base.fade_amount + amount };
      });
    },
    [slug, wallet],
  );

  const markClaimed = useCallback(() => setPosition((p) => (p ? { ...p, claimed: true } : p)), []);

  return { position, refresh, addStake, markClaimed };
}
