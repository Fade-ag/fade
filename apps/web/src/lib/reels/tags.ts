/** Keyword map: Kalshi market text + category -> FADE tags (uppercase). Pure. */

export interface TagInput {
  /** Market title, outcome label, event title/subtitle, series title (not tickers). */
  text: string[];
  /** Kalshi category (series/event), e.g. "Economics", "Sports". */
  category?: string | null;
  /** Kalshi series tags, e.g. ["Fed"], ["AI"]. */
  seriesTags?: string[] | null;
}

/** re: always; cats: category match; seriesTags: Kalshi series tag match; strict: ambiguous words, only inside these categories. */
type Rule = { tag: string; re?: RegExp; cats?: string[]; seriesTags?: RegExp; strict?: { re: RegExp; cats: string[] } };

/** Order = display priority (specific names first, broad buckets last). */
const RULES: Rule[] = [
  { tag: "NVDA", re: /\b(nvidia|nvda|jensen huang|jensen)\b/i },
  { tag: "TSLA", re: /\b(tesla|tsla|robotaxi|cybertruck|full self[- ]driving|optimus)\b/i, seriesTags: /^tesla$/i },
  { tag: "AAPL", re: /\b(apple|aapl|iphone|ipad|macbook|wwdc)\b/i, seriesTags: /^apple$/i },
  { tag: "PLTR", re: /\b(palantir|pltr)\b/i },
  { tag: "COIN", re: /\bcoinbase\b/i },
  { tag: "MSTR", re: /\b(microstrategy|mstr|saylor)\b/i },
  { tag: "MSFT", re: /\b(microsoft|msft)\b/i },
  { tag: "GOOGL", re: /\b(alphabet|googl|google)\b/i },
  { tag: "AMZN", re: /\b(amazon|amzn)\b/i },
  { tag: "META", re: /\b(meta platforms|zuckerberg)\b/i },
  { tag: "SPX", re: /(s&p ?500|\bspx\b|\bspy\b)/i },
  { tag: "NDX", re: /\b(nasdaq|ndx|qqq)\b/i },
  { tag: "FED", re: /\b(fed|federal reserve|fomc|powell|fed chair)\b/i, seriesTags: /^fed$/i },
  { tag: "CPI", re: /\b(cpi|inflation|pce)\b/i, seriesTags: /^inflation$/i },
  { tag: "RATES", re: /(\b(rate cuts?|rate hikes?|interest rates?|fed funds|basis points|treasury|10y|yields?)\b|\d\s?bps\b)/i, seriesTags: /^(fed|interest rates)$/i },
  { tag: "JOBS", re: /\b(payrolls|unemployment|jobs report|jobless)\b/i },
  { tag: "BTC", re: /\b(btc|bitcoin)\b/i },
  { tag: "ETH", re: /\b(eth|ethereum)\b/i },
  { tag: "SOL", re: /\b([Ss]olana|SOLANA|SOL)\b/ },
  { tag: "DOGE", re: /\bdogecoin\b/i, strict: { re: /\bDOGE\b/, cats: ["Crypto"] } },
  { tag: "HYPE", re: /\bhyperliquid\b/i, strict: { re: /\bHYPE\b/, cats: ["Crypto"] } },
  { tag: "XRP", re: /\bxrp\b/i, strict: { re: /\bripple\b/i, cats: ["Crypto"] } },
  { tag: "OIL", re: /\b(oil|wti|brent|crude|opec|gas prices?)\b/i },
  { tag: "GOLD", re: /\bgold (?:price|prices|futures|ounce|spot)\b/i, strict: { re: /\bgold\b/i, cats: ["Commodities"] } },
  { tag: "AI", re: /\b(ai|a\.i\.|artificial intelligence|openai|anthropic|chatgpt|gpt-?\d[\w.]*|claude|gemini|grok|xai|deepseek|llms?|agi)\b/i, seriesTags: /^ai$/i },
  { tag: "CRYPTO", cats: ["Crypto"] },
  { tag: "POLITICS", re: /\b(trump|congress|senate|house speaker|shutdown|supreme court|scotus|white house|impeach\w*)\b/i, cats: ["Politics"] },
  { tag: "ELECTIONS", re: /\b(elections?|primary|nominee|nomination|mayor|governor|presidential)\b/i, cats: ["Elections"] },
  { tag: "SPORTS", cats: ["Sports"] },
];

export const REEL_TAGS: readonly string[] = RULES.map((r) => r.tag);

const MAX_TAGS = 4;

/**
 * FADE tags for any text (a clip title, a headline) or for a Kalshi market with its
 * category and series tags. Same vocabulary as market_reels.tags.
 */
export function tagsFor(input: string | TagInput): string[] {
  const { text, category, seriesTags } = typeof input === "string" ? { text: [input], category: null, seriesTags: null } : input;
  const blob = text.filter(Boolean).join(" | ");
  const cat = category ?? "";
  const stags = seriesTags ?? [];
  const out: string[] = [];
  for (const r of RULES) {
    const hit =
      (r.cats?.includes(cat) ?? false) ||
      (r.re?.test(blob) ?? false) ||
      (r.strict ? r.strict.cats.includes(cat) && r.strict.re.test(blob) : false) ||
      (r.seriesTags ? stags.some((t) => r.seriesTags!.test(t)) : false);
    if (hit) out.push(r.tag);
  }
  // CRYPTO is the fallback bucket: dropped when a coin tag landed.
  const specific = out.filter((t) => t !== "CRYPTO");
  return (specific.length ? specific : out).slice(0, MAX_TAGS);
}
