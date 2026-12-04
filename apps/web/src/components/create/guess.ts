import type { Asset, DirectionName } from "@/lib/types";

/**
 * Reads a pasted call ("$BTC to 120k by friday", "eth sub 3k") into a partial battle:
 * asset, direction, target. Only fills what it is sure about; the form keeps the rest.
 */

const ASSET_WORDS: [Asset, RegExp][] = [
  ["BTC", /\$?\b(btc|bitcoin|xbt)\b/i],
  ["ETH", /\$?\b(eth|ethereum|ether)\b/i],
  ["SOL", /\$?\b(sol|solana)\b/i],
  ["HYPE", /\$?\b(hype|hyperliquid)\b/i],
  ["DOGE", /\$?\b(doge|dogecoin)\b/i],
];

// "to 120k" is direction-neutral: the target vs the live price decides it.
const UP = /\b(above|over|reclaim\w*|break\w*|pump\w*|moon\w*|send\w*|ath|higher|long\w*|bull\w*|rip\w*|flip\w*)\b/i;
const DOWN = /\b(below|under|sub|dump\w*|drop\w*|lose|loses|losing|crash\w*|nuke\w*|short\w*|bear\w*|fall\w*|lower|retrace\w*|wick\w*)\b/i;

export interface CallGuess {
  asset?: Asset;
  direction?: DirectionName;
  target?: number;
}

function firstIndex(text: string, re: RegExp) {
  const m = re.exec(text);
  return m ? m.index : -1;
}

/** "120k" -> 120000, "$58,000" -> 58000, "0.42" -> 0.42 */
function numbers(text: string): number[] {
  const out: number[] = [];
  const re = /\$?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*([km])?\b/gi;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const base = Number(m[1].replace(/,/g, ""));
    if (!Number.isFinite(base) || base <= 0) continue;
    const mult = m[2]?.toLowerCase() === "k" ? 1e3 : m[2]?.toLowerCase() === "m" ? 1e6 : 1;
    out.push(base * mult);
  }
  return out;
}

export function guessCall(text: string, prices: Partial<Record<Asset, number>>): CallGuess {
  const guess: CallGuess = {};

  let best = -1;
  for (const [asset, re] of ASSET_WORDS) {
    const i = firstIndex(text, re);
    if (i >= 0 && (best < 0 || i < best)) {
      best = i;
      guess.asset = asset;
    }
  }

  const up = firstIndex(text, UP);
  const down = firstIndex(text, DOWN);
  if (up >= 0 || down >= 0) guess.direction = down >= 0 && (up < 0 || down < up) ? "below" : "above";

  // Target: the number closest (in ratio) to the live price, within 3x either way.
  const live = guess.asset ? prices[guess.asset] : undefined;
  if (live && live > 0) {
    let pick: number | undefined;
    let score = Infinity;
    for (const n of numbers(text)) {
      const r = Math.abs(Math.log(n / live));
      if (r < Math.log(3) && r < score) {
        score = r;
        pick = n;
      }
    }
    if (pick != null) {
      guess.target = pick;
      if (!guess.direction) guess.direction = pick >= live ? "above" : "below";
    }
  }

  return guess;
}

/** Price step for nudges and rounding: 3 significant digits (BTC 100, ETH 10, SOL 1, DOGE 0.001). */
export function priceStep(p: number) {
  if (!Number.isFinite(p) || p <= 0) return 1;
  return 10 ** (Math.floor(Math.log10(p)) - 2);
}

export function decimalsFor(step: number) {
  return Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
}

export function roundTo(p: number, step: number) {
  return Number((Math.round(p / step) * step).toFixed(decimalsFor(step)));
}

/** Input text -> number. Accepts "$97,500", "97.5k", "0.31". */
export function parseAmount(s: string): number | null {
  const m = /^\s*\$?\s*([\d,]*\.?\d*)\s*([km])?\s*$/i.exec(s);
  if (!m || !m[1] || m[1] === ".") return null;
  const base = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(base)) return null;
  const mult = m[2]?.toLowerCase() === "k" ? 1e3 : m[2]?.toLowerCase() === "m" ? 1e6 : 1;
  return base * mult;
}

export function formatPlain(n: number, decimals: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: decimals });
}
