import type { BetRow, SideName } from "@/lib/types";
import type { BettorStatsRow, ChatMessage } from "./types";

/** Pure helpers shared by the live components, hooks and API routes. */

const num = (v: unknown, d = 0) => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : d;
};

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));

/** `8XK…3FD` (alerts, chat) or `@HANDLE` when an X handle is known. */
export function who(wallet: string, handle?: string | null) {
  if (handle) return `@${handle.replace(/^@/, "").toUpperCase()}`;
  const w = wallet.trim();
  return (w.length <= 7 ? w : `${w.slice(0, 3)}…${w.slice(-3)}`).toUpperCase();
}

export function verb(side: SideName) {
  return side === "ride" ? "RODE" : "FADED";
}

export function normalizeBet(r: Record<string, unknown>): BetRow | null {
  const side = str(r.side);
  if (side !== "ride" && side !== "fade") return null;
  const wallet = str(r.wallet);
  const battle_slug = str(r.battle_slug);
  if (!wallet || !battle_slug) return null;
  return {
    signature: str(r.signature),
    battle_slug,
    wallet,
    side,
    amount: num(r.amount),
    created_at: str(r.created_at) || new Date().toISOString(),
  };
}

export function betKey(b: Pick<BetRow, "signature" | "battle_slug" | "wallet">) {
  return `${b.signature}:${b.battle_slug}:${b.wallet}`;
}

export function normalizeMessage(r: Record<string, unknown> | null | undefined): ChatMessage | null {
  if (!r) return null;
  const id = num(r.id, NaN);
  const body = str(r.body);
  const author_wallet = str(r.author_wallet);
  if (!Number.isFinite(id) || !body || !author_wallet) return null;
  return {
    id,
    battle_slug: r.battle_slug == null ? null : str(r.battle_slug),
    author_wallet,
    author_handle: r.author_handle ? str(r.author_handle) : null,
    body,
    created_at: str(r.created_at),
  };
}

export function normalizeBettorStats(r: Record<string, unknown>): BettorStatsRow {
  return {
    wallet: str(r.wallet),
    handle: r.handle ? str(r.handle) : null,
    bets: num(r.bets),
    wins: num(r.wins),
    pnl: num(r.pnl),
    volume: num(r.volume),
    streak: num(r.streak),
  };
}
