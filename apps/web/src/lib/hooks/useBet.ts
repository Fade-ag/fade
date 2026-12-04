"use client";

import { PublicKey } from "@solana/web3.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fx } from "@/lib/fx";
import type { BattleRow, SideName } from "@/lib/types";
import { txErrorLabel } from "@/lib/wallet/chain";
import { useFadeWallet } from "@/lib/wallet/context";
import { placeBetIxs, projectedPayout } from "@/lib/wallet/sdk";
import { syncBattle } from "./api";
import { play } from "./sound";
import { toast } from "./useToast";

export interface Receipt {
  side: SideName;
  amount: number;
  win: number;
  signature: string;
}

export type BetStage = "sign" | "send";

interface Optimistic {
  side: SideName;
  amount: number;
  /** that side's pool when the bet left, so a realtime update can't double count it */
  base: number;
}

/** Pools with an in-flight bet folded in (never counted twice once the indexer has it). */
export function withOptimistic(b: BattleRow, o: Optimistic | null): BattleRow {
  if (!o) return b;
  const cur = o.side === "ride" ? b.ride_pool : b.fade_pool;
  const landed = cur >= o.base + o.amount - 1e-6;
  if (landed) return b;
  return o.side === "ride"
    ? { ...b, ride_pool: o.base + o.amount, ride_count: b.ride_count + 1 }
    : { ...b, fade_pool: o.base + o.amount, fade_count: b.fade_count + 1 };
}

/**
 * RIDE / FADE flow shared by the battle dock and reel quick bets:
 * SDK buildPlaceBetIxs → sendIxs (optimistic pool on sign) → confirm FX → /api/sync.
 */
export function useBet(battle: BattleRow, accept: (row: BattleRow | null) => void, onStake?: (side: SideName, amount: number) => void) {
  const w = useFadeWallet();
  const [pending, setPending] = useState<{ side: SideName; stage: BetStage } | null>(null);
  const [optimistic, setOptimistic] = useState<Optimistic | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [burst, setBurst] = useState(0);
  const [needsFunds, setNeedsFunds] = useState(false);
  const live = useRef(battle);
  useEffect(() => {
    live.current = battle;
  }, [battle]);

  // Drop the optimistic overlay once the real row has it (or after 20s regardless).
  useEffect(() => {
    if (!optimistic) return;
    const t = window.setTimeout(() => setOptimistic(null), 20_000);
    return () => window.clearTimeout(t);
  }, [optimistic]);

  const view = useMemo(() => withOptimistic(battle, optimistic), [battle, optimistic]);

  const bet = useCallback(
    async (side: SideName, amount: number, origin?: Element | null) => {
      if (pending) return;
      if (!w.enabled) {
        toast("WALLET OFFLINE", "fade");
        return;
      }
      if (!w.authenticated) {
        w.login();
        return;
      }
      if (!w.address) {
        toast("WALLET LOADING", "chrome");
        return;
      }
      if (!(amount > 0)) return;
      if (w.usdcBalance != null && w.usdcBalance + 1e-9 < amount) {
        setNeedsFunds(true);
        play("pop");
        toast("NOT ENOUGH tUSDC", "fade");
        return;
      }
      const b = live.current;
      setPending({ side, stage: "sign" });
      try {
        const ixs = await placeBetIxs({ battle: b, wallet: new PublicKey(w.address), side, amount });
        const signature = await w.sendIxs(ixs, {
          onSigned: () => {
            const cur = live.current;
            setOptimistic({ side, amount, base: side === "ride" ? cur.ride_pool : cur.fade_pool });
            setPending({ side, stage: "send" });
            play("whoosh");
          },
        });
        const cur = live.current;
        const win = projectedPayout(cur.ride_pool, cur.fade_pool, side, amount);
        setReceipt({ side, amount, win, signature });
        setNeedsFunds(false);
        setBurst((n) => n + 1);
        play("chip");
        if (origin) fx.sparksAt(origin, { tone: "gold", power: 2 });
        onStake?.(side, amount);
        const row = await syncBattle(b.slug, w.address, signature);
        if (row) {
          accept(row);
          setOptimistic(null);
        }
      } catch (e) {
        setOptimistic(null);
        const label = txErrorLabel(e);
        if (label === "NOT ENOUGH tUSDC") setNeedsFunds(true);
        toast(label, label === "CANCELLED" ? "chrome" : "fade");
      } finally {
        setPending(null);
      }
    },
    [pending, w, accept, onStake],
  );

  return { view, bet, pending, receipt, burst, needsFunds, clearReceipt: () => setReceipt(null) };
}
