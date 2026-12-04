/**
 * Clip -> tags -> one pair for the bottom dock. Pure.
 * First match wins, tag by tag in the clip's priority order: the most traded Kalshi market in
 * market_reels with that tag, else that tag's Pyth ticker with a real price (battle assets, the
 * equities lib/quotes can price). A broad tag (AI, POLITICS…) only pairs a market whose title
 * shares a subject word with the clip's title. No match on any tag: the clip is dropped.
 */

import { tagsFor } from "@/lib/reels/tags";
import type { PairKind } from "./types";

export interface PoolMarket {
  ticker: string;
  tags: string[];
  volume_24h: number;
  /** subjectWords(title + hook): what a clip on a broad tag must share with it. */
  words: ReadonlySet<string>;
}

export interface Pair {
  kind: PairKind;
  ref: string;
  score: number;
}

const BATTLE = new Set(["BTC", "ETH", "SOL", "HYPE", "DOGE"]);

/** Tag -> Pyth symbol for the ticker dock. Tags with no single instrument (FED, AI, POLITICS…) have none. */
const TAG_SYMBOL: Record<string, string> = {
  BTC: "Crypto.BTC/USD",
  ETH: "Crypto.ETH/USD",
  SOL: "Crypto.SOL/USD",
  HYPE: "Crypto.HYPE/USD",
  DOGE: "Crypto.DOGE/USD",
  XRP: "Crypto.XRP/USD",
  NVDA: "Equity.US.NVDA/USD",
  TSLA: "Equity.US.TSLA/USD",
  AAPL: "Equity.US.AAPL/USD",
  PLTR: "Equity.US.PLTR/USD",
  COIN: "Equity.US.COIN/USD",
  MSTR: "Equity.US.MSTR/USD",
  MSFT: "Equity.US.MSFT/USD",
  GOOGL: "Equity.US.GOOGL/USD",
  AMZN: "Equity.US.AMZN/USD",
  META: "Equity.US.META/USD",
  SPX: "Equity.US.SPY/USD",
  NDX: "Equity.US.QQQ/USD",
  GOLD: "Metal.XAU/USD",
};

export function symbolForTag(tag: string): string | null {
  return TAG_SYMBOL[tag] ?? null;
}

/** The FADE tag a dock symbol stands for (Metal.XAU/USD -> GOLD), else null. */
export function tagForSymbol(symbol: string): string | null {
  for (const [tag, sym] of Object.entries(TAG_SYMBOL)) if (sym === symbol) return tag;
  return null;
}

/** Battle asset behind a Pyth symbol (Crypto.SOL/USD -> SOL), else null. */
export function battleAssetOfSymbol(symbol: string): string | null {
  const m = /^Crypto\.([A-Z]+)\/USD$/.exec(symbol);
  return m && BATTLE.has(m[1]!) ? m[1]! : null;
}

/**
 * Buckets too wide to pair on their own: "Trump lights the Christmas tree" and a shutdown market
 * are both POLITICS. On these the clip's title must also name the market's subject.
 */
const BROAD = new Set(["AI", "CRYPTO", "POLITICS", "ELECTIONS", "SPORTS"]);

/** Words that name no subject (4+ letters; shorter ones are skipped anyway). */
const FILLER = new Set(
  (
    "will with from that this than what when which where there their they them have been about after before above below " +
    "into over under more most less next last first says said news live today week year years month down high hits " +
    "market markets stock stocks price prices release announce launch become leave wins president presidential " +
    "january february march april june july august september october november december"
  ).split(" "),
);

/** A title's subject words: lowercase, 4+ letters, no filler, plus each adjacent pair joined ("shut down" -> shutdown). */
export function subjectWords(text: string): Set<string> {
  const raw = (
    text
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .match(/[a-z]+(?:['\u2019][a-z]+)*/g) ?? []
  ).map((w) => w.replace(/['\u2019]s$/, "").replace(/['\u2019]/g, ""));
  const out = new Set<string>();
  const add = (w: string) => {
    const k = w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w;
    if (k.length >= 4 && !FILLER.has(k) && !FILLER.has(w)) out.add(k);
  };
  raw.forEach((w, i) => {
    add(w);
    if (i > 0) add(raw[i - 1]! + w);
  });
  return out;
}

function shares(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  for (const w of a) if (b.has(w)) return true;
  return false;
}

/** tagsFor, ordered by where each tag first shows up in the text (the subject usually comes first). */
function tagsInOrder(text: string, category?: string): string[] {
  const out: string[] = [];
  let prefix = "";
  for (const w of text.split(/\s+/)) {
    if (!w) continue;
    prefix = prefix ? `${prefix} ${w}` : w;
    for (const t of tagsFor({ text: [prefix], category })) if (!out.includes(t)) out.push(t);
  }
  return out;
}

/**
 * Tags for a clip: the title's first (it names the story), then the description's lead, each in
 * order of appearance. CRYPTO (the catch-all) only when nothing specific landed.
 */
export function clipTags(title: string, lead: string, category?: string): string[] {
  const all = [...new Set([...tagsInOrder(title, category), ...tagsInOrder(lead, category)])];
  const specific = all.filter((t) => t !== "CRYPTO");
  return (specific.length ? specific : all).slice(0, 4);
}

/** Kalshi 24h volume on a log scale (50K -> 4.7, 18M -> 7.3). */
function kalshiScore(volume24h: number): number {
  return Math.round(Math.log10(Math.max(0, volume24h) + 1) * 100) / 100;
}

/**
 * The pair for these tags, or null (drop the clip). Tags in priority order; per tag, its most
 * traded Kalshi market first, else its Pyth ticker (so a Meta clip gets META, not an Apple market).
 * On a BROAD tag only markets sharing a subject word with `title` count. The first tag that names
 * an instrument (BTC, NVDA…) is the clip's subject: it pairs or nothing does, never a later mention.
 * `markets` null = market_reels isn't there: tickers only.
 * `priced` = Pyth symbols with a real price right now; `liveAssets` = battle assets with an open battle.
 */
export function pairFor(
  tags: readonly string[],
  title: string,
  markets: readonly PoolMarket[] | null,
  priced: { has(symbol: string): boolean },
  liveAssets: ReadonlySet<string>,
): Pair | null {
  let words: Set<string> | null = null;
  for (const tag of tags) {
    const broad = BROAD.has(tag);
    let best: PoolMarket | null = null;
    for (const m of markets ?? []) {
      if (!m.tags.includes(tag) || (best && m.volume_24h <= best.volume_24h)) continue;
      if (broad && !shares((words ??= subjectWords(title)), m.words)) continue;
      best = m;
    }
    if (best) return { kind: "kalshi", ref: best.ticker, score: kalshiScore(best.volume_24h) };
    const sym = symbolForTag(tag);
    if (!sym) continue;
    if (!priced.has(sym)) return null;
    const asset = battleAssetOfSymbol(sym);
    return { kind: "ticker", ref: sym, score: asset && liveAssets.has(asset) ? 6 : 4.5 };
  }
  return null;
}

/** Every Pyth symbol these tags could pair with (to price them in one call). */
export function symbolsForTags(tags: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const t of tags) {
    const s = symbolForTag(t);
    if (s) out.add(s);
  }
  return [...out];
}
