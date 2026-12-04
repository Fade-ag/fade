"use client";

import { motion } from "motion/react";
import { Sheet } from "@/components/app/Sheet";
import { EchoButton } from "@/components/ui/EchoButton";
import { Num } from "@/components/ui/Num";
import { cn } from "@/lib/cn";
import { play } from "@/lib/hooks/sound";
import { kalshiTradeHref } from "@/lib/reels/href";
import { closeKalshiSheet, setKalshiSide, useKalshiSheetRequest, useSheetHostTurn, type KalshiSheetRequest, type KalshiSide } from "@/lib/reels/sheet";
import { useMarket } from "@/lib/reels/useMarket";
import { closeLabel, compactCount } from "./format";

/**
 * Renders the Kalshi sheet whenever openKalshiSheet() is called. Mount it once near the
 * root; extra hosts stay idle.
 */
export function KalshiSheetHost() {
  const mine = useSheetHostTurn();
  const request = useKalshiSheetRequest();
  if (!mine) return null;
  return <KalshiSheet request={request} onClose={closeKalshiSheet} onSide={setKalshiSide} />;
}

/** Market title, side, live price, and the way out to Kalshi. Trading happens on the user's own Kalshi account. */
export function KalshiSheet({
  request,
  onClose,
  onSide,
}: {
  request: KalshiSheetRequest | null;
  onClose: () => void;
  onSide: (side: KalshiSide) => void;
}) {
  const { market, error } = useMarket(request?.ticker ?? null);
  const pv = request?.preview;
  const side = request?.side ?? "yes";
  const title = market?.title ?? pv?.title ?? "";
  const hook = market?.hook ?? pv?.hook ?? null;
  const yes = market?.yes_price ?? pv?.yes_price ?? null;
  const no = market?.no_price ?? pv?.no_price ?? null;
  const url = market?.kalshi_url ?? pv?.kalshi_url ?? null;
  const closes = closeLabel(market?.close_time ?? pv?.close_time ?? null);
  const vol = market?.volume_24h ?? pv?.volume_24h ?? null;
  const closed = market ? !market.tradable : error && !pv;

  const trade = () => {
    if (!url) return;
    play("whoosh");
    window.open(kalshiTradeHref(url), "_blank", "noopener,noreferrer");
  };

  return (
    <Sheet open={!!request} onClose={onClose} label="Trade on Kalshi">
      <div className="px-5 pb-2">
        <div className="flex items-center justify-between">
          <span className="type-label text-mute">KALSHI</span>
          {closes && <span className="num text-[11px] tracking-[0.04em] text-dim">{closes}</span>}
        </div>
        {hook && <p className="type-display mt-3 text-[22px] leading-[1.02] text-balance text-fg">{hook}</p>}
        <p className={cn("leading-snug", hook ? "mt-2 text-[14px] text-mute" : "mt-2.5 text-[17px] text-fg")}>{title}</p>

        <div className="mt-5 grid grid-cols-2 gap-2" role="radiogroup" aria-label="Side">
          <SideTile side="yes" price={yes} on={side === "yes"} onPick={onSide} />
          <SideTile side="no" price={no} on={side === "no"} onPick={onSide} />
        </div>

        <EchoButton
          tone={side === "yes" ? "ride" : "fade"}
          size="xl"
          className="mt-4 w-full"
          disabled={!url || closed}
          onClick={trade}
          aria-label="Trade on Kalshi (opens in a new tab)"
        >
          {closed ? "MARKET CLOSED" : "TRADE ON KALSHI ↗"}
        </EchoButton>
        <p className="mt-3 text-center text-[12.5px] text-mute">You trade on your own Kalshi account.</p>
        {vol != null && vol > 0 && (
          <p className="num mt-4 text-center text-[10.5px] tracking-[0.08em] text-dim">VOL 24H {compactCount(vol)}</p>
        )}
      </div>
    </Sheet>
  );
}

function SideTile({ side, price, on, onPick }: { side: KalshiSide; price: number | null; on: boolean; onPick: (s: KalshiSide) => void }) {
  const yes = side === "yes";
  return (
    <motion.button
      type="button"
      role="radio"
      aria-checked={on}
      whileTap={{ scale: 0.97 }}
      onClick={() => {
        if (on) return;
        play("click");
        onPick(side);
      }}
      className={cn(
        "flex h-[76px] flex-col justify-between rounded-[16px] border px-3.5 py-3 text-left transition-colors",
        on
          ? yes
            ? "border-ride/70 bg-ride/[0.08] shadow-[0_0_28px_-10px_rgb(184_255_44/0.8)]"
            : "border-fade/70 bg-fade/[0.08] shadow-[0_0_28px_-10px_rgb(255_46_91/0.8)]"
          : "border-line bg-ink-2/60",
      )}
    >
      <span className={cn("type-display text-[11px] tracking-[0.06em]", on ? (yes ? "text-ride" : "text-fade") : "text-mute")}>
        {yes ? "RIDE · YES" : "FADE · NO"}
      </span>
      <span className={cn("num text-[26px] leading-none", on ? "text-fg" : "text-mute")}>
        {price == null ? "–" : <><Num value={price} format="int" />¢</>}
      </span>
    </motion.button>
  );
}
