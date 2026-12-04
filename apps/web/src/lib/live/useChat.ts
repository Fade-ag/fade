"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { getFreshIdentityToken } from "@/lib/auth/token";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useFadeWallet } from "@/lib/wallet/context";
import { onRows } from "./realtime";
import { normalizeMessage } from "./shape";
import { popFor } from "./sound";
import type { ChatMessage } from "./types";

/**
 * Battle chat (slug) or lobby chat (null): last messages from Supabase + Realtime inserts.
 * One shared store per room, so every mounted chat for a room shares one fetch and one channel.
 * Posting goes through POST /api/live/chat with the Privy identity token.
 */

export type ChatStatus = "offline" | "loading" | "ready";
export type ChatError = "auth" | "slow" | "empty" | "offline" | "failed";
export type SendResult = { ok: true; message: ChatMessage } | { ok: false; error: ChatError; retryAfter?: number };

export const CHAT_MAX = 140;
const PAGE = 50;
const KEEP = 120;
const LINGER_MS = 4000;
const STALE_AFTER_HIDDEN_MS = 15_000;

interface Snapshot {
  messages: ChatMessage[];
  status: ChatStatus;
  /** Newest message that arrived live (not from a fetch), and when (client clock). */
  arrived: ChatMessage | null;
  arrivedAt: number;
}

interface Room {
  slug: string | null;
  snap: Snapshot;
  listeners: Set<() => void>;
  off: (() => void) | null;
  timer: ReturnType<typeof setTimeout> | null;
  loading: Promise<void> | null;
}

const rooms = new Map<string, Room>();
const LOADING: Snapshot = { messages: [], status: "loading", arrived: null, arrivedAt: 0 };
const OFFLINE: Snapshot = { messages: [], status: "offline", arrived: null, arrivedAt: 0 };

const roomKey = (slug: string | null) => (slug ? `b:${slug}` : "lobby");

function update(room: Room, next: Partial<Snapshot>) {
  room.snap = { ...room.snap, ...next };
  for (const l of [...room.listeners]) l();
}

function merge(list: ChatMessage[], add: ChatMessage[]): ChatMessage[] {
  const seen = new Set(list.map((m) => m.id));
  const fresh = add.filter((m) => !seen.has(m.id));
  if (!fresh.length) return list;
  return [...list, ...fresh].sort((a, b) => a.id - b.id).slice(-KEEP);
}

function load(room: Room): Promise<void> {
  const sb = supabaseBrowser();
  if (!sb) return Promise.resolve();
  room.loading ??= (async () => {
    try {
      const base = sb.from("chat_messages").select("id, battle_slug, author_wallet, author_handle, body, created_at");
      const q = room.slug ? base.eq("battle_slug", room.slug) : base.is("battle_slug", null);
      const { data, error } = await q.order("id", { ascending: false }).limit(PAGE);
      if (error || !Array.isArray(data)) throw error ?? new Error("no data");
      const got = (data as Record<string, unknown>[])
        .map((r) => normalizeMessage(r))
        .filter((m): m is ChatMessage => m !== null)
        .reverse();
      update(room, { messages: merge(room.snap.messages, got), status: "ready" });
    } catch {
      // Table missing (migration not applied) or network down: chat is offline, never faked.
      if (room.snap.status === "loading") update(room, { status: "offline" });
    } finally {
      room.loading = null;
    }
  })();
  return room.loading;
}

function subscribeRoom(slug: string | null, onChange: () => void): () => void {
  if (!supabaseBrowser()) return () => {};
  const key = roomKey(slug);
  let room = rooms.get(key);
  if (!room) {
    room = { slug, snap: LOADING, listeners: new Set(), off: null, timer: null, loading: null };
    rooms.set(key, room);
  }
  const r = room;
  if (r.timer) {
    clearTimeout(r.timer);
    r.timer = null;
  }
  r.listeners.add(onChange);
  if (!r.off) {
    // Subscribe first, then fetch: merge() drops the overlap.
    r.off = onRows("chat_messages", "INSERT", slug ? `battle_slug=eq.${slug}` : null, (row) => {
      const msg = normalizeMessage(row);
      if (!msg || msg.battle_slug !== r.slug) return;
      update(r, { messages: merge(r.snap.messages, [msg]), arrived: msg, arrivedAt: Date.now(), status: "ready" });
    });
    void load(r);
  }
  return () => {
    r.listeners.delete(onChange);
    if (r.listeners.size || r.timer) return;
    r.timer = setTimeout(() => {
      r.timer = null;
      if (r.listeners.size || rooms.get(key) !== r) return;
      r.off?.();
      r.off = null;
      rooms.delete(key);
    }, LINGER_MS);
  };
}

/** Adds a message we just posted (Realtime will echo it; merge dedupes). */
function accept(slug: string | null, msg: ChatMessage) {
  const room = rooms.get(roomKey(slug));
  if (room) update(room, { messages: merge(room.snap.messages, [msg]), status: "ready" });
}

export interface ChatState {
  messages: ChatMessage[];
  status: ChatStatus;
  /** Signed in with a wallet and an identity token: the composer can post. */
  canPost: boolean;
  /** Privy is configured (otherwise posting is impossible here). */
  canLogin: boolean;
  login: () => void;
  /** The viewer's wallet (to mark their own lines). */
  me: string | null;
  sending: boolean;
  send: (body: string) => Promise<SendResult>;
}

/**
 * @param slug battle slug, or null for the lobby
 * @param opts.active this chat is on screen (plays `sfx.pop` for others' new lines)
 */
export function useChat(slug: string | null, opts: { active?: boolean } = {}): ChatState {
  const active = opts.active ?? true;
  const wallet = useFadeWallet();
  const key = roomKey(slug);

  const subscribe = useCallback((cb: () => void) => subscribeRoom(slug, cb), [slug]);
  const getSnapshot = useCallback(() => (supabaseBrowser() ? (rooms.get(key)?.snap ?? LOADING) : OFFLINE), [key]);
  const snap = useSyncExternalStore(subscribe, getSnapshot, () => LOADING);

  // Pop for other people's fresh lines (once per id across all mounted chats).
  const me = wallet.address;
  const { arrived, arrivedAt } = snap;
  useEffect(() => {
    if (!active || !arrived || arrived.author_wallet === me) return;
    if (Date.now() - arrivedAt > 4000) return;
    popFor(arrived.id);
  }, [arrived, arrivedAt, active, me]);

  // Phones drop sockets in the background: refetch after a long hidden spell.
  useEffect(() => {
    if (!supabaseBrowser()) return;
    let hiddenAt = 0;
    const onVis = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > STALE_AFTER_HIDDEN_MS) {
        const room = rooms.get(key);
        if (room) void load(room);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [key]);

  const [sending, setSending] = useState(false);
  const { authenticated, identityToken, address, login } = wallet;

  const send = useCallback(
    async (text: string): Promise<SendResult> => {
      const body = text.trim();
      if (!body) return { ok: false, error: "empty" };
      if (!supabaseBrowser()) return { ok: false, error: "offline" };
      if (!authenticated) {
        login();
        return { ok: false, error: "auth" };
      }
      setSending(true);
      try {
        const token = await getFreshIdentityToken();
        if (!token) {
          login();
          return { ok: false, error: "auth" };
        }
        const res = await fetch("/api/live/chat", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
          body: JSON.stringify({ slug, body, wallet: address }),
        });
        if (res.status === 429) {
          return { ok: false, error: "slow", retryAfter: Number(res.headers.get("retry-after")) || 3 };
        }
        if (res.status === 401 || res.status === 403) return { ok: false, error: "auth" };
        if (res.status === 503) return { ok: false, error: "offline" };
        const json = (await res.json().catch(() => null)) as { message?: Record<string, unknown>; error?: string } | null;
        const msg = normalizeMessage(json?.message);
        if (!res.ok || !msg) return { ok: false, error: res.status === 400 ? "empty" : "failed" };
        accept(slug, msg);
        return { ok: true, message: msg };
      } catch {
        return { ok: false, error: "failed" };
      } finally {
        setSending(false);
      }
    },
    [slug, authenticated, address, login],
  );

  return {
    messages: snap.messages,
    status: snap.status,
    canPost: wallet.enabled && authenticated && !!identityToken && !!address,
    canLogin: wallet.enabled,
    login,
    me,
    sending,
    send,
  };
}
