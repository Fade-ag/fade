"use client";

import { normalizeBattle } from "@/lib/data/shape";
import type { BattleRow } from "@/lib/types";

/** Thin clients for the backend routes in CONTRACT.md. Network failures resolve to null. */

async function post<T>(url: string, body: unknown, headers: Record<string, string> = {}): Promise<{ ok: boolean; status: number; json: T | null }> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as T | null;
    return { ok: res.ok, status: res.status, json };
  } catch {
    return { ok: false, status: 0, json: null };
  }
}

function battleOf(json: { battle?: Record<string, unknown> } | null): BattleRow | null {
  return json?.battle ? normalizeBattle(json.battle) : null;
}

/** POST /api/sync: chain → Supabase for one battle (+ position, + bet when a signature is given). */
export async function syncBattle(slug: string, wallet?: string | null, signature?: string | null) {
  const { json } = await post<{ battle?: Record<string, unknown> }>("/api/sync", {
    slug,
    ...(wallet ? { wallet } : {}),
    ...(signature ? { signature } : {}),
  });
  return battleOf(json);
}

/** POST /api/keeper/settle for one slug (permissionless, idempotent). */
export async function requestSettle(slug: string) {
  return (await post("/api/keeper/settle", { slug })).ok;
}

/** POST /api/battles/meta (creator only: the Privy identity token must own the creator wallet). */
export async function postBattleMeta(
  body: { slug: string; tweetUrl: string } | { slug: string; handle: string; callText: string },
  identityToken: string,
) {
  const { ok, status, json } = await post<{ battle?: Record<string, unknown> }>("/api/battles/meta", body, {
    authorization: `Bearer ${identityToken}`,
  });
  return { ok, status, battle: battleOf(json) };
}

export interface ResolvedPost {
  tweetId: string;
  handle: string;
  name: string | null;
  avatarUrl: string | null;
  text: string;
  createdAt: string | null;
}

export async function resolveXPost(url: string, signal?: AbortSignal): Promise<ResolvedPost | null> {
  try {
    const res = await fetch(`/api/x/resolve?url=${encodeURIComponent(url)}`, { signal });
    if (!res.ok) return null;
    const json = (await res.json()) as Partial<ResolvedPost>;
    if (!json.handle || !json.text) return null;
    return {
      tweetId: String(json.tweetId ?? ""),
      handle: String(json.handle).replace(/^@/, ""),
      name: json.name ?? null,
      avatarUrl: json.avatarUrl ?? null,
      text: String(json.text),
      createdAt: json.createdAt ?? null,
    };
  } catch {
    return null;
  }
}

/** POST /api/kol/verify with the Privy identity token. */
export async function verifyKol(identityToken: string, wallet: string) {
  return post<{ handle?: string; assigned?: string[]; error?: string }>(
    "/api/kol/verify",
    { wallet },
    { authorization: `Bearer ${identityToken}` },
  );
}
