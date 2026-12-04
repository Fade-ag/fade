"use client";

import { useEffect, useRef, useState } from "react";
import type { StatusName } from "@/lib/types";
import type { BattleRead } from "./types";

/**
 * The battle's read (GET /api/live/read/[slug]): signals + verdict + tags.
 * Polls slowly while visible (the server caches; Claude runs at most every 10 min per battle),
 * stops once the read is final. Components mounted together share one request.
 */

export type ReadStatus = "loading" | "ready" | "offline";

const POLL_MS = 30_000;
const SHARE_MS = 8_000;

/** `at` = when the server computed it (client clock; CDN `Age` subtracted) so countdowns stay true. */
type Got = { read: BattleRead | null; offline: boolean; at: number };

const recent = new Map<string, Got>();
const inflight = new Map<string, Promise<Got>>();

async function fetchRead(slug: string, force: boolean): Promise<Got> {
  const hit = recent.get(slug);
  if (!force && hit && Date.now() - hit.at < SHARE_MS) return hit;
  let p = inflight.get(slug);
  if (!p) {
    // A failed poll keeps the last good read instead of blanking the UI.
    const fail = (): Got => (hit?.read ? hit : { read: null, offline: true, at: Date.now() });
    p = (async (): Promise<Got> => {
      try {
        const res = await fetch(`/api/live/read/${encodeURIComponent(slug)}`, { cache: "no-store" });
        if (!res.ok) return fail();
        const read = (await res.json()) as BattleRead;
        if (!read || typeof read.verdict !== "string" || !read.signals) return fail();
        const age = Number(res.headers.get("age"));
        return { read, offline: false, at: Date.now() - (age > 0 ? Math.min(age, 120) * 1000 : 0) };
      } catch {
        return fail();
      }
    })().then((r) => {
      recent.set(slug, r);
      inflight.delete(slug);
      return r;
    });
    inflight.set(slug, p);
  }
  return p;
}

/**
 * @param opts.status pass the battle's status: a change (e.g. to settled) refetches at once
 * @returns read (null until loaded), status, and `fetchedAt` (ms, client clock) for ticking secsLeft
 */
export function useRead(slug: string | null | undefined, opts: { status?: StatusName } = {}) {
  const [state, setState] = useState<{ slug: string | null; read: BattleRead | null; status: ReadStatus; fetchedAt: number }>({
    slug: slug ?? null,
    read: null,
    status: "loading",
    fetchedAt: 0,
  });
  const status = opts.status;
  const seen = useRef<{ slug: string | null | undefined; status: StatusName | undefined }>({ slug, status });

  useEffect(() => {
    if (!slug) return;
    // The battle's status changed under us (e.g. settled): skip the shared cache once.
    const forceFirst = seen.current.slug === slug && seen.current.status !== status;
    seen.current = { slug, status };
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let first = true;
    let done = false;
    let running = false;

    const run = async () => {
      timer = null;
      if (document.visibilityState === "hidden" || running) return; // resumes on visibilitychange
      running = true;
      const r = await fetchRead(slug, first ? forceFirst : false);
      running = false;
      first = false;
      if (!alive) return;
      setState({
        slug,
        read: r.read,
        status: r.read ? "ready" : r.offline ? "offline" : "loading",
        fetchedAt: r.at,
      });
      done = !!r.read?.final;
      if (!done) timer = setTimeout(run, POLL_MS);
    };
    const onVis = () => {
      if (document.visibilityState === "visible" && timer == null && !done) void run();
    };

    void run();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [slug, status]);

  if (state.slug !== (slug ?? null)) return { read: null, status: "loading" as ReadStatus, fetchedAt: 0 };
  return { read: state.read, status: state.status, fetchedAt: state.fetchedAt };
}
