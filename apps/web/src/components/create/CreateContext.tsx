"use client";

import dynamic from "next/dynamic";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { play } from "@/lib/hooks/sound";
import type { Asset } from "@/lib/types";

// Loaded on first open: keeps the form (and its web3 imports) out of first paint.
const CreateSheet = dynamic(() => import("./CreateSheet").then((m) => m.CreateSheet), { ssr: false });

/** Starting values for a sheet opened from a market (a CALL IT card, a clip's ticker). */
export interface CreatePreset {
  asset?: Asset;
}

interface CreateCtx {
  isOpen: boolean;
  /** Plain open; safe to pass straight to onClick. */
  open: () => void;
  /** Opens the sheet on a market: `openWith({ asset: "SOL" })`. */
  openWith: (preset: CreatePreset) => void;
  close: () => void;
}

const Ctx = createContext<CreateCtx>({ isOpen: false, open: () => {}, openWith: () => {}, close: () => {} });

export function useCreateSheet() {
  return useContext(Ctx);
}

/** Hosts the Create Battle sheet once for the whole app shell. */
export function CreateProvider({ children }: { children: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  const [used, setUsed] = useState(false);
  const [preset, setPreset] = useState<CreatePreset | null>(null);
  const openWith = useCallback((p: CreatePreset | null) => {
    play("whoosh");
    setPreset(p);
    setUsed(true);
    setOpen(true);
  }, []);
  const open = useCallback(() => openWith(null), [openWith]);
  const close = useCallback(() => setOpen(false), []);
  const value = useMemo(() => ({ isOpen, open, openWith, close }), [isOpen, open, openWith, close]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {used && <CreateSheet open={isOpen} onClose={close} preset={preset} />}
    </Ctx.Provider>
  );
}
