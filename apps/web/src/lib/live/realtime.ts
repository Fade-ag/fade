"use client";

import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { supabaseBrowser } from "@/lib/supabase/client";

/**
 * Shared Supabase Realtime subscriptions for the live kit.
 *
 * supabase-js hands back the SAME channel instance for a repeated topic, and adding
 * postgres_changes / presence listeners to a joined channel throws. So:
 * - row feeds get a private `live:*` topic each and are shared per (table, event, filter);
 * - presence rooms (`viewers:*`, must be identical across clients) are opened once per tab.
 * Both are ref-counted and linger briefly after the last subscriber leaves, so reel swipes
 * that remount components don't churn sockets. Everything is a no-op without Supabase env.
 */

/** Supabase env is present (inlined at build time, so server and client agree). */
export const LIVE_ON = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

type Row = Record<string, unknown>;
export type LiveTable = "bets" | "battles" | "chat_messages";
type RowListener = (row: Row) => void;

const LINGER_MS = 2500;
const noop = () => {};
let seq = 0;

// ---------------------------------------------------------------------------
// Row feeds (postgres_changes)
// ---------------------------------------------------------------------------

interface Feed {
  listeners: Set<RowListener>;
  channel: RealtimeChannel;
  timer: ReturnType<typeof setTimeout> | null;
}

const feeds = new Map<string, Feed>();

/**
 * Calls `listener` with each new row (INSERT) or updated row (UPDATE) on a public table.
 * `filter` is a Realtime filter such as `battle_slug=eq.AbC123`. Returns an unsubscribe.
 */
export function onRows(
  table: LiveTable,
  event: "INSERT" | "UPDATE",
  filter: string | null,
  listener: RowListener,
): () => void {
  const sb = supabaseBrowser();
  if (!sb) return noop;
  const key = `${table}:${event}:${filter ?? "*"}`;
  let feed = feeds.get(key);
  if (!feed) {
    const listeners = new Set<RowListener>();
    const channel = sb
      .channel(`live:${key}:${++seq}`)
      .on("postgres_changes", { event, schema: "public", table, ...(filter ? { filter } : {}) }, (payload) => {
        const row = payload.new as Row | undefined;
        if (!row || typeof row !== "object") return;
        for (const l of [...listeners]) {
          try {
            l(row);
          } catch {
            // one bad listener never breaks the feed
          }
        }
      })
      .subscribe();
    feed = { listeners, channel, timer: null };
    feeds.set(key, feed);
  }
  const f = feed;
  if (f.timer) {
    clearTimeout(f.timer);
    f.timer = null;
  }
  f.listeners.add(listener);
  return () => {
    f.listeners.delete(listener);
    if (f.listeners.size > 0 || f.timer) return;
    f.timer = setTimeout(() => {
      f.timer = null;
      if (f.listeners.size > 0 || feeds.get(key) !== f) return;
      feeds.delete(key);
      void sb.removeChannel(f.channel).catch(noop);
    }, LINGER_MS);
  };
}

// ---------------------------------------------------------------------------
// Presence rooms (viewer counts)
// ---------------------------------------------------------------------------

type CountListener = (count: number | null) => void;

interface Room {
  topic: string;
  channel: RealtimeChannel | null;
  count: number | null;
  listeners: Set<CountListener>;
  /** Subscribers that want this tab counted. */
  trackers: number;
  tracking: boolean;
  joined: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

const rooms = new Map<string, Room>();
/** Topics whose previous channel is still leaving (a new one must wait). */
const leaving = new Map<string, Promise<unknown>>();
let tabKey: string | null = null;

function presenceKey() {
  tabKey ??=
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return tabKey;
}

function emit(room: Room) {
  for (const l of [...room.listeners]) l(room.count);
}

function syncTrack(room: Room) {
  const ch = room.channel;
  if (!ch || !room.joined) return;
  const want = room.trackers > 0;
  if (want && !room.tracking) {
    room.tracking = true;
    void ch.track({ at: Date.now() }).catch(noop);
  } else if (!want && room.tracking) {
    room.tracking = false;
    void ch.untrack().catch(noop);
  }
}

function openRoom(sb: SupabaseClient, room: Room) {
  const pending = leaving.get(room.topic);
  if (pending) {
    void pending.then(() => {
      if (rooms.get(room.topic) === room && !room.channel) openRoom(sb, room);
    });
    return;
  }
  const ch = sb.channel(room.topic, { config: { presence: { key: presenceKey() } } });
  room.channel = ch;
  ch.on("presence", { event: "sync" }, () => {
    room.count = Object.keys(ch.presenceState()).length;
    emit(room);
  }).subscribe((status) => {
    if (status === "SUBSCRIBED") {
      // (Re)joined: presence must be sent again.
      room.joined = true;
      room.tracking = false;
      syncTrack(room);
    } else {
      room.joined = false;
      room.tracking = false;
    }
  });
}

/**
 * Joins a presence room. `track` = count this tab as a viewer. The listener gets the
 * number of tracked tabs, or null until the first sync. Returns a leave function.
 */
export function joinRoom(topic: string, track: boolean, listener: CountListener): () => void {
  const sb = supabaseBrowser();
  if (!sb) return noop;
  let room = rooms.get(topic);
  if (!room) {
    room = { topic, channel: null, count: null, listeners: new Set(), trackers: 0, tracking: false, joined: false, timer: null };
    rooms.set(topic, room);
    openRoom(sb, room);
  }
  const r = room;
  if (r.timer) {
    clearTimeout(r.timer);
    r.timer = null;
  }
  r.listeners.add(listener);
  if (track) r.trackers++;
  syncTrack(r);
  listener(r.count);

  let left = false;
  return () => {
    if (left) return;
    left = true;
    r.listeners.delete(listener);
    if (track) r.trackers = Math.max(0, r.trackers - 1);
    syncTrack(r);
    if (r.listeners.size > 0 || r.timer) return;
    r.timer = setTimeout(() => {
      r.timer = null;
      if (r.listeners.size > 0 || rooms.get(topic) !== r) return;
      rooms.delete(topic);
      const ch = r.channel;
      if (!ch) return;
      const done = sb.removeChannel(ch).catch(noop);
      leaving.set(topic, done);
      void done.finally(() => {
        if (leaving.get(topic) === done) leaving.delete(topic);
      });
    }, LINGER_MS);
  };
}

/** Presence topic for a battle (null = lobby). Never `battle:{slug}`: useLiveBattle owns that topic. */
export function viewersTopic(slug: string | null) {
  return slug ? `viewers:battle:${slug}` : "viewers:lobby";
}
