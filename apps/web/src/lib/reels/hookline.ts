/**
 * Rules-based reel hooks: 4–6 words, uppercase, literal (no AI). Dates are absolute
 * ("DEC 9"), never "TONIGHT": a stored hook must stay true until the market closes.
 */

export interface HookInput {
  /** Market title: a question ("Will …?") or "X wins". */
  title: string;
  /** Market outcome label (Kalshi yes_sub_title): "Hike 25bps", "Kansas City". */
  yesSub?: string | null;
  /** Event title / subtitle: "Kansas City vs Los Angeles R" / "KC vs LAR (Dec 3)". */
  eventTitle?: string | null;
  eventSub?: string | null;
  seriesTicker: string;
  category?: string | null;
  /** When the outcome happens (event strike date, game time…), ISO. */
  when?: string | null;
}

const MIN_WORDS = 4;
const MAX_WORDS = 6;
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** "DEC 9" in US Eastern time (Kalshi's clock), or null. */
export function shortDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric" }).formatToParts(d);
  const m = Number(parts.find((p) => p.type === "month")?.value);
  const day = Number(parts.find((p) => p.type === "day")?.value);
  return m >= 1 && m <= 12 && day ? `${MONTHS[m - 1]} ${day}` : null;
}

/** $50000.00 -> $50K, $3824.99 -> $3,825, $3.5000 -> $3.50; bare numbers: 1,250,000 -> 1.25M, 6845.5 -> 6,845.5. */
function compactNumber(raw: string, money: boolean): string {
  const n = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(n)) return raw;
  const abs = Math.abs(n);
  const units: [number, string][] = [
    [1e12, "T"],
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "K"],
  ];
  if (abs >= 10_000) {
    for (const [v, s] of units) {
      if (abs >= v) {
        const x = n / v;
        const fixed = Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(2);
        const txt = fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed;
        return `${txt}${s}`;
      }
    }
  }
  if (money) {
    if (abs >= 100) return Math.round(n).toLocaleString("en-US");
    return Number.isInteger(n) ? String(n) : n.toFixed(2);
  }
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

const REPLACE: [RegExp, string | ((...m: string[]) => string)][] = [
  [/\*+/g, ""],
  [/\s*·\s*/g, " "],
  [/\s*\([^)]*\)/g, ""],
  [/^will\s+/i, ""],
  [/^there\s+be\s+/i, ""],
  [/^it\s+(?=rain|snow)/i, ""],
  [/^(?:full game|1st half|first half):\s*/i, ""],
  [/\?+\s*$/, ""],
  [/\bthe CEO of ([A-Z][\w.&-]*)(?:\s+(?:Corporation|Corp\.?|Inc\.?|Company|Co\.))?/i, "$1 CEO"],
  [/\s+(?:Corporation|Corp\.?|Inc\.?|Holdings|plc)(?=[\s,?]|$)/gi, ""],
  [/\ba definitive,? binding agreement\b.*?\b(?:acquire|merge|combine)\b.*?(?=\s+(?:before|by)\s|$)/i, "a merger deal"],
  [/\btrimmed mean\s+/gi, ""],
  [/\b(?:the\s+)?rate of\s+(?=CPI|inflation|PCE)/gi, ""],
  [/\bfor the year ending in\b/gi, "in"],
  [/\breach\s+(?=below|above|less|more)/gi, ""],
  [/\bSecretary of (?:the\s+)?(Defense|Treasury|Commerce|Labor|Energy|Education|Agriculture|Transportation|Interior|Homeland Security|War|Veterans Affairs)\b/g, "$1 Secretary"],
  [/\bPrime Minister of (?:the\s+)?([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)/g, "$1 PM"],
  [/\s+following the\s.+$/i, ""],
  [/\bFederal Reserve\b/gi, "Fed"],
  [/\b(hike|cut|raise|lower)\s+(?:interest\s+)?rates\s+by\s+/gi, "$1 "],
  [/\s+at (?:their|its|the) (\w+)(?: \d{4})? meeting\b/gi, " in $1"],
  [/\bBitcoin\b/gi, "BTC"],
  [/\bEthereum\b/gi, "ETH"],
  [/\bSolana\b/gi, "SOL"],
  [/\bDogecoin\b/gi, "DOGE"],
  [/\bU\.S\.(?:A\.)?/g, "US"],
  [/\bUnited States\b/gi, "US"],
  [/\s+by \d{1,2}(?::\d{2})?\s?(?:am|pm)(?:\s?(?:ET|EST|EDT|UTC|PT))?\s+on\s+/gi, " by "],
  [/\s+at \d{1,2}(?::\d{2})?\s?(?:am|pm)(?:\s?(?:ET|EST|EDT|UTC|PT))?/gi, ""],
  [/\bnominee for (?:the\s+)?Presidency for (?:the\s+)?(\w+) party\b/gi, "$1 presidential nominee"],
  [/\b(\d+(?:\.\d+)?)\s+(million|billion|thousand)\b/gi, (_m, n, u) => `${n}${u[0].toUpperCase() === "T" ? "K" : u[0].toUpperCase()}`],
  [/\b(January|February|March|April|May|June|July|August|September|October|November|December)\b/gi, (m) => m.slice(0, 3)],
  [/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.?\s+(\d{1,2}),?\s+\d{4}\b/gi, "$1 $2"],
  [/\$\s?([\d,]+(?:\.\d+)?)/g, (_m, n) => `$${compactNumber(n, true)}`],
  [/\b(\d{1,3}(?:,\d{3})+|\d{5,}|\d{4}(?=\.\d))(?:\.\d+)?\b/g, (m) => compactNumber(m, false)],
  [/\bmore than\b|\bgreater than\b|\babove\b/gi, ">"],
  [/\bless than\b|\bfewer than\b|\bbelow\b/gi, "<"],
  [/\s+or more\b/gi, "+"],
  [/\bpercent\b/gi, "%"],
  [/\bpoints\b/gi, "PTS"],
  [/\b(?:national\s+)?championship\b/gi, "title"],
  [/:\s+/g, " "],
  [/\bthat\s+/gi, ""],
  [/\b(?:the|a|an|be|been|their)\s+/gi, ""],
];

/** Trailing time clause ("by Jan 1", "in 2026", "before 2027"). */
const TRAILING_TIME = /\s+(?:by|before|in|on|during|this|for)\s+(?:the\s+)?(?:end of\s+)?(?:[A-Z]{3}\s+\d{1,2}|\d{4}|Q[1-4](?:\s+\d{4})?|[A-Za-z]{3,9}(?:\s+\d{4})?|year|week|month)$/i;
/** "on DEC 12" -> "DEC 12" saves a word and keeps the date. */
const DATE_PREP = /\s+(?:on|by)\s+(?=(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}$)/i;
const STOP_TAIL = /^(?:of|for|to|in|on|at|by|the|and|or|with|from|vs\.?|a|an|over|under|>|<|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)$/i;
const FILLER = /^(?:to|of|for|goes|get|gets|any)$/i;

function words(s: string) {
  return s.split(/\s+/).filter(Boolean);
}

/** Fit to MAX_WORDS, cheapest cut first: date preposition, mid-sentence year, time clause, filler, then truncate. */
function finish(text: string): string {
  let w = words(text.replace(/\s+([>%+<])/g, " $1"));
  const join = () => w.join(" ");
  if (w.length > MAX_WORDS && DATE_PREP.test(join())) {
    const shorter = words(join().replace(DATE_PREP, " "));
    if (shorter.length <= MAX_WORDS) w = shorter;
  }
  for (let i = w.length - 2; w.length > MAX_WORDS && i > 0; i--) if (/^20\d{2}$/.test(w[i])) w.splice(i, 1);
  // "in Nov 2026" -> "in Nov": the month alone is enough
  if (w.length > MAX_WORDS && /^20\d{2}$/.test(w[w.length - 1]) && /^[A-Za-z]{3}$/.test(w[w.length - 2])) w.pop();
  while (w.length > MAX_WORDS && TRAILING_TIME.test(join())) w = words(join().replace(TRAILING_TIME, ""));
  for (let i = w.length - 1; w.length > MAX_WORDS && i > 0; i--) if (FILLER.test(w[i])) w.splice(i, 1);
  if (w.length > MAX_WORDS) w = w.slice(0, MAX_WORDS);
  // A dangling preposition or a cut-off date goes; "IN NOV" stays.
  const MONTH = /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)$/i;
  while (w.length > 1 && STOP_TAIL.test(w[w.length - 1]) && !(MONTH.test(w[w.length - 1]) && /^in$/i.test(w[w.length - 2] ?? ""))) w.pop();
  return `${join().replace(/[,:;.\s]+$/, "")}?`.toUpperCase();
}

/** Range / threshold markets reuse the event question: "BTC price on Dec 4?" + "$95,000 to $95,999.99". */
function bracket(h: HookInput): string | null {
  const sub = (h.yesSub ?? "").trim();
  const range = sub.match(/^\$?([\d,.]+)\s*(?:to|-|–)\s*\$?([\d,.]+)$/);
  const edge = sub.match(/^(above|below|over|under|at least|more than|less than)\s+\$?([\d,.]+%?)/i);
  const orEdge = sub.match(/^\$?([\d,.]+%?)\s+or\s+(above|more|higher|below|less|lower)$/i);
  if (!range && !edge && !orEdge) return null;
  const subject = (h.title.match(/^(?:will\s+)?(?:the\s+)?(.+?)\s+(?:price|close|closing|level|value|rate|high|low)\b/i)?.[1] ?? "")
    .replace(/\bBitcoin\b/i, "BTC")
    .replace(/\bEthereum\b/i, "ETH")
    .replace(/\bSolana\b/i, "SOL");
  if (!subject || /^(?:the|a|an)$/i.test(subject) || words(subject).length > 2) return null;
  const money = /\$/.test(sub) || /\b(?:BTC|ETH|SOL|DOGE|XRP|HYPE|Bitcoin|Ethereum|Solana|gold|silver|oil|gas)\b/i.test(h.title);
  const fmt = (n: string) => `${money ? "$" : ""}${compactNumber(n, money)}`;
  const date = shortDate(h.when);
  const val = (n: string) => (n.endsWith("%") ? n : fmt(n));
  // "$49,000 or above" is inclusive: "$49K+" / "$49K OR LESS", never ">" / "<".
  const mid = range
    ? `${fmt(range[1])}-${fmt(String(Math.round(Number(range[2].replace(/,/g, "")))))}`
    : orEdge
      ? /above|more|higher/i.test(orEdge[2])
        ? `${val(orEdge[1])}+`
        : `${val(orEdge[1])} OR LESS`
      : /at least/i.test(edge![1])
        ? `${val(edge![2])}+`
        : `${/above|over|more/i.test(edge![1]) ? ">" : "<"} ${val(edge![2])}`;
  return finish(`${subject} ${mid}${date ? ` ${date}` : ""}`);
}

function fedDecision(h: HookInput): string | null {
  if (!/^KXFEDDECISION$/i.test(h.seriesTicker)) return null;
  const sub = (h.yesSub ?? "").trim();
  const date = shortDate(h.when);
  const tail = date ? ` ${date}` : "";
  if (/maintain|hold|unchanged/i.test(sub)) return `FED HOLDS RATES${tail}?`;
  const m = sub.match(/^(hike|cut)\s*(>?\s*\d+\s*bps)/i);
  if (!m) return null;
  const verb = m[1].toLowerCase() === "hike" ? "HIKES" : "CUTS";
  return `FED ${verb} ${m[2].replace(/\s+/g, "").toUpperCase()}${tail}?`;
}

/** "Kansas City wins" + "Kansas City vs Los Angeles R" + "KC vs LAR (Dec 3)" -> "KC BEATS LAR DEC 3?" */
function headToHead(h: HookInput): string | null {
  if (h.category !== "Sports" || /^will\b/i.test(h.title)) return null;
  const win = h.title.match(/^(.+?)\s+wins?(?:\s+the\s+.+)?$/i);
  if (!win || /:/.test(h.title)) return null;
  const winner = (h.yesSub || win[1]).trim();
  const sideNames = (h.eventTitle ?? "").replace(/^[^:]*:\s*/, "").split(/\s+(?:vs\.?|at|@)\s+/i).map((s) => s.trim());
  const subMatch = (h.eventSub ?? "").match(/^(.+?)\s+(?:vs\.?|at|@)\s+(.+?)(?:\s*\(([^)]+)\))?$/i);
  const abbrs = subMatch ? [subMatch[1].trim(), subMatch[2].trim()] : sideNames;
  // "(Dec 3)" in the event subtitle is the game day; the market's own close can fall after midnight.
  const date = subMatch?.[3]?.toUpperCase() ?? shortDate(h.when);
  const tail = date ? ` ${date}` : "";
  if (/^(tie|draw)$/i.test(winner) && abbrs.length === 2) return `${abbrs[0]} ${abbrs[1]} DRAW${tail}?`.toUpperCase();
  const w = winner.toLowerCase();
  const i = sideNames.findIndex((n) => {
    const s = n.toLowerCase();
    return s === w || w.endsWith(` ${s}`) || s.endsWith(` ${w}`);
  });
  if (sideNames.length === 2 && abbrs.length === 2 && i >= 0) {
    const a = abbrs[i];
    const b = abbrs[1 - i];
    if (words(a).length + words(b).length <= 3) return `${a} BEATS ${b}${tail}?`.toUpperCase();
  }
  const who = words(winner).slice(-2).join(" ");
  const hook = `${who} WINS${tail}?`.toUpperCase();
  return words(hook).length >= 3 ? hook : null;
}

/** Teams from the event subtitle "CIN at CLE (Dec 6)" -> ["CIN", "CLE", "DEC 6"]. */
function matchup(h: HookInput): [string, string, string | null] | null {
  const m = (h.eventSub ?? "").match(/^(.+?)\s+(?:vs\.?|at|@)\s+(.+?)(?:\s*\(([^)]+)\))?$/i);
  return m ? [m[1].trim(), m[2].trim(), m[3]?.trim().toUpperCase() ?? null] : null;
}

/** "Full Game: over 42.5 points scored?" + "CIN at CLE (Dec 6)" -> "CIN-CLE OVER 42.5 PTS DEC 6?" */
function gameTotal(h: HookInput): string | null {
  if (h.category !== "Sports") return null;
  const m = h.title.match(/^(?:full game:\s*)?(over|under)\s+([\d.]+)\s+(points|goals|runs)\s+scored\??$/i);
  const teams = matchup(h);
  if (!m || !teams) return null;
  const unit = m[3].toLowerCase() === "points" ? "PTS" : m[3].toUpperCase();
  const hook = `${teams[0]}-${teams[1]} ${m[1]} ${m[2]} ${unit}${teams[2] ? ` ${teams[2]}` : ""}?`.toUpperCase();
  return words(hook).length <= MAX_WORDS ? hook : `${teams[0]}-${teams[1]} ${m[1]} ${m[2]} ${unit}?`.toUpperCase();
}

/** "Georgia Southern wins by over 3.5 points" -> "GEORGIA SOUTHERN WINS BY 4+ PTS?"; 1st half -> "TOULOUSE UP 2+ AT HALF?" */
function spread(h: HookInput): string | null {
  if (h.category !== "Sports") return null;
  const m = h.title.match(/^(.+?)\s+wins\s+by\s+(?:over|more than)\s+([\d.]+)\s+(points|goals|runs)(\s+in the 1st half)?\??$/i);
  if (!m) return null;
  const team = words(m[1]).slice(-2).join(" ");
  const n = Math.floor(Number(m[2])) + 1;
  if (!Number.isFinite(n)) return null;
  if (m[4]) return `${team} UP ${n}+ AT HALF?`.toUpperCase();
  const unit = m[3].toLowerCase() === "points" ? "PTS" : m[3].toUpperCase();
  const hook = `${team} WINS BY ${n}+ ${unit}?`.toUpperCase();
  return words(hook).length <= MAX_WORDS ? hook : `${team} WINS BY ${n}+?`.toUpperCase();
}

/** "Hero World Challenge: Sam Burns wins" -> "SAM BURNS WINS HERO WORLD CHALLENGE?" */
function tournament(h: HookInput): string | null {
  const m = h.title.match(/^(.+?):\s+(.+?)\s+wins?$/i);
  if (!m) return null;
  const who = words(m[2]).slice(-2);
  const room = Math.max(1, MAX_WORDS - who.length - 1);
  const event = words(m[1].replace(/\b(winner|champion(ship)?)\b/gi, "").trim()).slice(0, room);
  return `${who.join(" ")} WINS ${event.join(" ")}?`.toUpperCase();
}

export function makeHook(h: HookInput): string {
  const special = fedDecision(h) ?? gameTotal(h) ?? spread(h) ?? tournament(h) ?? headToHead(h) ?? bracket(h);
  if (special) return special;

  let s = h.title.trim();
  // Market titles that are just an outcome ("Above 4.5%") read better with the event question.
  if (words(s).length < 3 && h.eventTitle) s = `${h.eventTitle.replace(/\?+$/, "")} ${s}`;
  for (const [re, to] of REPLACE) s = s.replace(re, to as string);
  let out = finish(s);
  if (words(out).length < MIN_WORDS) {
    const date = shortDate(h.when);
    if (date && !out.includes(date)) out = finish(`${out.replace(/\?$/, "")} ${date}`);
  }
  return out;
}
