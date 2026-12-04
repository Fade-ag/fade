/**
 * Seeds market_reels with curated Kalshi themes and hand-tuned hooks. Every row is a real,
 * open Kalshi market at its live price (nothing invented).
 *
 *   cd ~/fade && npx tsx apps/web/scripts/seed-reels.ts
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (read from apps/web/.env.local).
 * An empty table gets the seeds as the LIVE feed (rank 1..n). Otherwise new seeds join the
 * bench after the last rank and the next /api/cron/sync-kalshi run ranks them by volume; a
 * seed market already in the table only gets its hand-tuned hook.
 */
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { buildReel, reelTags, reelTitle, siblingsShareTitle } from "../src/lib/reels/build";
import { shortDate } from "../src/lib/reels/hookline";
import { getCharts, getEvent, getSeries, getSeriesQuotes, isTradable, mid, type EventInfo, type Quote } from "../src/lib/reels/kalshi";

type Pick = "top" | "likeliest" | "nearest50";

interface Theme {
  name: string;
  series: string;
  /** Which market of the series: most traded, most likely outcome, or closest to a coin flip. */
  pick: Pick;
  /** Only the series' soonest event (next Fed meeting, next CPI print). */
  soonest?: boolean;
  /** Hand-tuned hook for the picked market; null falls back to the rules-based one. */
  hook: (q: Quote, ev: EventInfo) => string | null;
}

const up = (s: string) => s.replace(/\s+/g, " ").trim().toUpperCase();
const day = (q: Quote, ev: EventInfo) => shortDate(ev.strike_date ?? q.expected_at ?? q.close_time);

const THEMES: Theme[] = [
  {
    name: "FED",
    series: "KXFEDDECISION",
    pick: "likeliest",
    soonest: true,
    hook: (q, ev) => {
      const d = day(q, ev);
      if (!d) return null;
      if (/maintain|hold/i.test(q.yes_sub_title)) return `FED HOLDS RATES ON ${d}?`;
      const m = q.yes_sub_title.match(/^(hike|cut)\s*(>?\s*\d+\s*bps)/i);
      return m ? up(`FED ${m[1].toLowerCase() === "hike" ? "HIKES" : "CUTS"} ${m[2].replace(/\s+/g, "")} ON ${d}?`) : null;
    },
  },
  { name: "BTC", series: "KXBTC50VS100", pick: "top", hook: () => "BTC HITS $50K BEFORE $100K?" },
  { name: "NVDA", series: "KXJENSENOUT", pick: "top", hook: (q) => (/leave in (\d{4})/i.test(q.title) ? `JENSEN LEAVES NVIDIA IN ${q.title.match(/leave in (\d{4})/i)![1]}?` : null) },
  {
    name: "AI",
    series: "KXCLAUDE",
    pick: "top",
    hook: (q) => {
      const m = q.title.match(/release (.+?) before (\w{3})\w* (\d{1,2})/i);
      return m ? up(`${m[1].replace(/\s*\([^)]*\)/g, "")} SHIPS BEFORE ${m[2]} ${m[3]}?`) : null;
    },
  },
  {
    name: "CPI",
    series: "KXCPIYOY",
    pick: "nearest50",
    soonest: true,
    hook: (q) => {
      const x = q.yes_sub_title.match(/above\s+([\d.]+%)/i)?.[1];
      const mon = q.title.match(/ending in (\w{3})/i)?.[1];
      return x && mon ? up(`${mon} CPI ABOVE ${x} YOY?`) : null;
    },
  },
  { name: "POLITICS", series: "KXGOVTSHUTDOWN", pick: "top", hook: (q, ev) => (day(q, ev) ? `GOVERNMENT SHUT DOWN ON ${day(q, ev)}?` : null) },
  {
    name: "SPX",
    series: "KXINXPOS",
    pick: "top",
    hook: (q) => {
      const y = q.title.match(/Dec 31, (20\d{2})/)?.[1];
      return /positive growth/i.test(q.yes_sub_title) && y ? `S&P 500 FINISHES ${y} GREEN?` : null;
    },
  },
  {
    name: "ETH",
    series: "KXETHMINY",
    pick: "nearest50",
    hook: (q) => {
      const x = q.yes_sub_title.match(/below\s+\$([\d,]+)/i)?.[1];
      const y = q.title.match(/by \w{3} 1, (20\d{2})/i)?.[1];
      return x && y ? `ETH BELOW $${Number(x.replace(/,/g, "")).toLocaleString("en-US")} BEFORE ${y}?` : null;
    },
  },
];

function choose(quotes: Quote[], theme: Theme, nowMs: number): Quote | null {
  let qs = quotes.filter((q) => isTradable(q, nowMs, 2 * 3600_000) && mid(q) >= 4 && mid(q) <= 96 && q.volume > 0);
  if (!qs.length) return null;
  if (theme.soonest) {
    const close = (q: Quote) => Date.parse(q.close_time ?? "") || Infinity;
    const first = qs.reduce((a, b) => (close(b) < close(a) ? b : a));
    qs = qs.filter((q) => q.event_ticker === first.event_ticker);
  }
  const score = (q: Quote) => (theme.pick === "top" ? q.volume24h : theme.pick === "likeliest" ? mid(q) : -Math.abs(mid(q) - 50));
  return qs.reduce((a, b) => (score(b) > score(a) ? b : a));
}

async function main() {
  const root = typeof __dirname !== "undefined" ? path.resolve(__dirname, "..") : path.resolve(process.cwd(), "apps/web");
  try {
    process.loadEnvFile(path.join(root, ".env.local"));
  } catch {
    /* env may already be set */
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing");
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const nowMs = Date.now();

  const picked: { theme: Theme; q: Quote; ev: EventInfo; hook: string; tags: string[]; title: string }[] = [];
  for (const theme of THEMES) {
    const q = choose(await getSeriesQuotes(theme.series), theme, nowMs);
    const ev = q ? await getEvent(q.event_ticker) : null;
    if (!q || !ev) {
      console.log(`skip ${theme.name}: no open, two-sided ${theme.series} market`);
      continue;
    }
    const series = await getSeries(theme.series).catch(() => null);
    const hook = theme.hook(q, ev);
    if (!hook) {
      console.log(`skip ${theme.name}: hook template did not fit ${q.ticker}`);
      continue;
    }
    const tags = [...new Set([theme.name, ...reelTags(q, ev, series)])].filter((t) => t !== "CRYPTO").slice(0, 4);
    picked.push({ theme, q, ev, hook, tags, title: reelTitle(q, ev, siblingsShareTitle(ev.markets, q)) });
  }
  if (!picked.length) throw new Error("no theme produced a market");

  const charts = await getCharts(picked.map((p) => p.q.ticker));
  const { data: existing, error: readErr } = await sb.from("market_reels").select("ticker, rank, active").in("ticker", picked.map((p) => p.q.ticker));
  if (readErr) throw new Error(`market_reels read failed: ${readErr.message}`);
  type Have = { ticker: string; rank: number | null; active: boolean };
  const have = new Map(((existing ?? []) as Have[]).map((r) => [r.ticker, r] as const));
  // A seed takes over the slot of another market of its event already in the feed (one reel per event).
  const { data: siblings, error: sibErr } = await sb
    .from("market_reels")
    .select("ticker, event_ticker, rank, active")
    .in("event_ticker", picked.map((p) => p.q.event_ticker))
    .not("rank", "is", null);
  if (sibErr) throw new Error(`market_reels read failed: ${sibErr.message}`);
  const retire: string[] = [];
  for (const p of picked) {
    const own = have.get(p.q.ticker)?.rank ?? Infinity;
    const others = ((siblings ?? []) as (Have & { event_ticker: string })[]).filter((r) => r.event_ticker === p.q.event_ticker && r.ticker !== p.q.ticker);
    if (!others.length) continue;
    const best = others.reduce((a, b) => ((a.rank ?? Infinity) <= (b.rank ?? Infinity) ? a : b));
    if ((best.rank ?? Infinity) < own) have.set(p.q.ticker, { ticker: p.q.ticker, rank: best.rank, active: best.active });
    retire.push(...others.map((r) => r.ticker));
  }
  const { count: activeCount } = await sb.from("market_reels").select("ticker", { count: "exact", head: true }).eq("active", true);
  const { data: last } = await sb.from("market_reels").select("rank").not("rank", "is", null).order("rank", { ascending: false }).limit(1);
  const empty = !activeCount;
  let nextRank = empty ? 1 : ((last?.[0]?.rank as number | undefined) ?? 0) + 1;

  const rows = picked.map((p) => {
    const old = have.get(p.q.ticker);
    const ranked = old?.rank != null;
    const rank = ranked ? old.rank : nextRank++;
    const active = ranked ? old.active : empty;
    return buildReel(p.q, p.ev, { title: p.title, hook: p.hook, tags: p.tags, rank, active, chart: charts.get(p.q.ticker) ?? null });
  });
  if (retire.length) {
    const { error: retErr } = await sb.from("market_reels").update({ active: false, rank: null }).in("ticker", retire);
    if (retErr) throw new Error(`market_reels retire failed: ${retErr.message}`);
  }
  const { error } = await sb.from("market_reels").upsert(rows.map((r) => ({ ...r, updated_at: new Date().toISOString() })), { onConflict: "ticker" });
  if (error) throw new Error(`market_reels upsert failed: ${error.message}`);

  for (const r of rows) {
    console.log(`${String(r.rank ?? "-").padStart(3)} ${r.active ? "LIVE " : "bench"} ${r.hook.padEnd(34)} YES ${String(r.yes_price).padStart(2)}¢ NO ${String(r.no_price).padStart(2)}¢  ${r.ticker}`);
  }
  console.log(`seeded ${rows.length} reels${empty ? " (feed was empty: they are the LIVE feed)" : ""}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
