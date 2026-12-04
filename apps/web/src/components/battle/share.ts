"use client";

import { usd } from "@/lib/format";
import { targetLine } from "@/lib/data/shape";
import { play } from "@/lib/hooks/sound";
import { toast } from "@/lib/hooks/useToast";
import type { BattleRow } from "@/lib/types";
import type { Receipt } from "@/lib/hooks/useBet";

/** Native share sheet on phones; X intent + copied link elsewhere. */
export async function shareBattle(
  battle: Pick<BattleRow, "slug" | "kol_handle" | "asset" | "direction" | "target_price">,
  receipt?: Pick<Receipt, "side" | "amount" | "win"> | null,
) {
  const url = `${window.location.origin}/b/${battle.slug}`;
  const who = battle.kol_handle ? `@${battle.kol_handle}` : "this call";
  const line = targetLine(battle);
  const text = receipt
    ? `${receipt.side === "ride" ? "RODE" : "FADED"} ${who}: ${line}. ${usd(receipt.amount)} to win ${usd(receipt.win, { cents: true })}`
    : `RIDE or FADE ${who}: ${line}`;
  play("pop");

  const coarse = window.matchMedia("(pointer: coarse)").matches;
  if (coarse && typeof navigator.share === "function") {
    try {
      await navigator.share({ text, url });
      return;
    } catch (e) {
      if ((e as DOMException)?.name === "AbortError") return;
    }
  }
  window.open(
    `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`,
    "_blank",
    "noopener,noreferrer",
  );
  try {
    await navigator.clipboard.writeText(url);
    toast("LINK COPIED");
  } catch {
    // clipboard blocked: the intent window already has the link
  }
}
