// Fictional KOL price calls (the handles were checked absent on X, 2026-12-03). Shared by scripts/localnet-lib.ts
// (localnet and scripts/seed-devnet.ts) and the web's /api/cron/upkeep, which keeps KOL battles open on devnet.
import type { Asset } from "./constants";
import type { Direction } from "./types";

export interface KolCall {
  asset: Asset;
  direction: Direction;
  /** Target = live price x (1 + move), 4 significant digits. */
  move: number;
  kol: string;
  reason: string;
}

export const KOL_CALLS: readonly KolCall[] = [
  { asset: "ETH", direction: "above", move: 0, kol: "quartzwhale_77", reason: "Bids keep stepping up." },
  { asset: "BTC", direction: "above", move: 0.003, kol: "deltafennec", reason: "Shorts are crowded." },
  { asset: "SOL", direction: "above", move: 0.01, kol: "moth_on_chart", reason: "Onchain volume is back." },
  { asset: "HYPE", direction: "above", move: 0.025, kol: "basaltbull_9", reason: "Buybacks soak up every dip." },
  { asset: "DOGE", direction: "below", move: -0.02, kol: "nimbuspleb", reason: "The breakout failed twice." },
  { asset: "BTC", direction: "below", move: -0.015, kol: "orbit_otter_x", reason: "Funding is too hot to hold." },
];

export const kolTarget = (spot: number, move: number) => Number((spot * (1 + move)).toPrecision(4));

export const fmtTarget = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 8 });

/** The call's "when" for a timer in whole hours: "in 6 hours", "by this time tomorrow", "in 3 days" (48 h and up). */
export function kolWhen(hours: number): string {
  if (hours === 24) return "by this time tomorrow";
  if (hours >= 48 && hours % 24 === 0) return `in ${hours / 24} days`;
  return `in ${hours} hour${hours === 1 ? "" : "s"}`;
}

/** "SOL over $69.18 in 2 hours. Onchain volume is back." */
export function kolCallText(call: Pick<KolCall, "asset" | "direction" | "reason">, target: number, when: string): string {
  return `${call.asset} ${call.direction === "above" ? "over" : "under"} $${fmtTarget(target)} ${when}. ${call.reason}`;
}
