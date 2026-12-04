import type { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import type { BattleRead, ReadSignals } from "@/lib/live/types";
import { describeError } from "@/lib/server/http";
import { claudeRead } from "./claude";
import { aiDailyCap, aiEnabled, liveDb } from "./config";
import { aiFacts, computeFacts, type Facts, loadBattle, moved, rulesRead, type Verdict } from "./signals";

/**
 * GET /api/live/read/[slug]. Signals are computed fresh on every request (cheap, deterministic).
 * The verdict comes from the cached Claude read while it still holds, else from the rules in
 * ./signals (labeled SIGNAL, never AI). Claude runs only server-side, after a response (next/server `after`),
 * and only when claim_ai_read grants it: >= 10 min apart per open battle, one final read per
 * battle, AI_READ_DAILY_CAP per UTC day. Client polling never maps 1:1 to Claude calls.
 */

const MIN = 60_000;
const AI_GAP_S = 600; // >= 10 min between Claude reads of one open battle
const AI_MAX_AGE = 60 * MIN; // refresh a quiet battle's Claude read at most hourly
const SERVE_AI_QUIET = 70 * MIN; // serve a Claude read this long while its signals still hold
const SERVE_AI_MOVED = 20 * MIN; // ...but only this long once they moved (refresh pending or capped)
const ATTEMPT_GAP = MIN; // per instance: background work per battle at most once a minute
const STUCK_FINAL = 2 * MIN; // a claimed final read that never landed: freeze the rules read

interface Stored extends Verdict {
  signals: ReadSignals | null;
  ai: boolean;
  final: boolean;
  created_at: string;
}

// ---------------------------------------------------------------------------
// cache (battle_reads) + background refresh
// ---------------------------------------------------------------------------

async function loadStored(sb: SupabaseClient, slug: string): Promise<Stored | null> {
  const { data, error } = await sb
    .from("battle_reads")
    .select("signals, verdict, tags, lean, ai, final, created_at")
    .eq("battle_slug", slug)
    .maybeSingle();
  if (error) throw new Error(`battle_reads query failed: ${error.message}`);
  if (!data) return null;
  const r = data as Record<string, unknown>;
  return {
    signals: r.signals && typeof r.signals === "object" ? (r.signals as ReadSignals) : null,
    verdict: String(r.verdict ?? ""),
    tags: Array.isArray(r.tags) ? r.tags.map(String) : [],
    lean: r.lean === "ride" || r.lean === "fade" ? r.lean : null,
    ai: r.ai === true,
    final: r.final === true,
    created_at: String(r.created_at ?? ""),
  };
}

type Row = Verdict & { signals: ReadSignals; ai: boolean; model: string | null; final: boolean };

async function store(sb: SupabaseClient, slug: string, row: Row) {
  const { error } = await sb.from("battle_reads").upsert(
    {
      battle_slug: slug,
      signals: row.signals,
      verdict: row.verdict,
      tags: row.tags,
      lean: row.lean,
      ai: row.ai,
      model: row.model,
      final: row.final,
      created_at: new Date().toISOString(),
    },
    { onConflict: "battle_slug" },
  );
  if (error) throw new Error(`battle_reads upsert failed: ${error.message}`);
}

const attempts = new Map<string, number>();
function shouldAttempt(slug: string, now: number) {
  if (now - (attempts.get(slug) ?? 0) < ATTEMPT_GAP) return false;
  if (attempts.size > 5000) attempts.clear();
  attempts.set(slug, now);
  return true;
}

async function refresh(sb: SupabaseClient, f: Facts, rules: Verdict, wantAi: boolean) {
  const slug = f.battle.slug;
  try {
    if (wantAi) {
      const { data: granted, error } = await sb.rpc("claim_ai_read", {
        p_slug: slug,
        p_final: f.final,
        p_daily_cap: aiDailyCap(),
        p_min_gap_seconds: AI_GAP_S,
      });
      if (error) throw new Error(`claim_ai_read failed: ${error.message}`);
      if (granted === true) {
        const ai = await claudeRead(aiFacts(f));
        if (ai) {
          // An open read that lost a race with settlement must not replace the final read.
          if (!f.final && (await loadStored(sb, slug))?.final) return;
          await store(sb, slug, { ...ai, signals: f.signals, ai: true, final: f.final });
          return;
        }
      } else if (f.final) {
        // Another request holds the final claim: let it land unless it is stuck.
        const { data: claim } = await sb
          .from("ai_read_calls")
          .select("created_at")
          .eq("battle_slug", slug)
          .eq("final", true)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        const at = claim ? Date.parse(String((claim as { created_at: unknown }).created_at)) : 0;
        if (at && Date.now() - at < STUCK_FINAL) return;
      }
      if (!f.final) return; // open: keep serving the cached or rules read
    }
    // Final read without Claude (off, over the cap, refused, failed): freeze the rules read.
    await store(sb, slug, { ...rules, signals: f.signals, ai: false, model: null, final: true });
  } catch (e) {
    console.error(`[live/read] refresh ${slug}: ${describeError(e)}`);
  }
}

/** The read for one battle + how long a shared cache may keep it (seconds). */
export async function getBattleRead(slug: string): Promise<{ read: BattleRead; maxAge: number }> {
  const sb = liveDb();
  const battle = await loadBattle(sb, slug);
  const now = Date.now();
  const [facts, stored] = await Promise.all([computeFacts(sb, battle, now), loadStored(sb, slug)]);

  // Settled or void with a stored final read: frozen.
  if (facts.final && stored?.final && stored.verdict) {
    return {
      read: {
        signals: stored.signals ?? facts.signals,
        verdict: stored.verdict,
        tags: stored.tags,
        lean: stored.lean,
        ai: stored.ai,
        final: true,
        updatedAt: stored.created_at,
      },
      maxAge: 3600,
    };
  }

  const ai = aiEnabled();
  const rules = rulesRead(facts);
  const age = stored ? now - (Date.parse(stored.created_at) || 0) : Infinity;
  const changed = stored?.ai ? moved(stored.signals, facts.signals) : true;
  const cachedAi =
    !facts.final && stored?.ai && stored.verdict && age < (changed ? SERVE_AI_MOVED : SERVE_AI_QUIET) ? stored : null;

  // Background: a Claude read when due, or the frozen rules read once the battle is over.
  const due = !stored?.ai || age >= AI_MAX_AGE || (age >= AI_GAP_S * 1000 && changed);
  const wantAi = ai && (facts.final || due);
  if ((wantAi || facts.final) && shouldAttempt(slug, now)) {
    after(() => refresh(sb, facts, rules, wantAi));
  }

  const v = cachedAi ?? rules;
  return {
    read: {
      signals: facts.signals,
      verdict: v.verdict,
      tags: v.tags,
      lean: v.lean,
      ai: !!cachedAi,
      // With Claude on, a final read may still land: keep clients polling until it is stored.
      final: facts.final && !ai,
      updatedAt: cachedAi ? cachedAi.created_at : new Date(now).toISOString(),
    },
    maxAge: facts.final ? 20 : 10,
  };
}
