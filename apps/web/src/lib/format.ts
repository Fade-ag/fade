/** Number formatting for FADE. Every number on screen goes through here. */

export function usd(n: number, opts: { compact?: boolean; cents?: boolean } = {}) {
  if (!Number.isFinite(n)) return "$0";
  const sign = n < 0 ? "-" : "";
  const a = Math.abs(n);
  if (opts.compact && a >= 1000) {
    const units: [number, string][] = [
      [1e9, "B"],
      [1e6, "M"],
      [1e3, "K"],
    ];
    for (const [v, s] of units) {
      if (a >= v) {
        const x = a / v;
        return `${sign}$${x >= 100 ? x.toFixed(0) : x.toFixed(1).replace(/\.0$/, "")}${s}`;
      }
    }
  }
  const digits = opts.cents || (a > 0 && a < 10) ? 2 : 0;
  return `${sign}$${a.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** Asset price: more decimals for small prices (DOGE), none for BTC. */
export function price(n: number) {
  if (!Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  const digits = a >= 1000 ? 0 : a >= 1 ? 2 : a >= 0.01 ? 4 : 6;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function mult(n: number) {
  if (!Number.isFinite(n) || n <= 0) return "—";
  return `${n >= 10 ? n.toFixed(1) : n.toFixed(2)}x`;
}

export function pct(n: number, digits = 2) {
  if (!Number.isFinite(n)) return "—";
  return `${n > 0 ? "+" : ""}${n.toFixed(digits)}%`;
}

/** 3725 -> "01:02:05"; >= 1 day -> "1D 04:12:09". */
export function countdown(totalSecs: number) {
  const s = Math.max(0, Math.floor(totalSecs));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const hms = [h, m, sec].map((v) => String(v).padStart(2, "0")).join(":");
  return d > 0 ? `${d}D ${hms}` : hms;
}

export function shortAddr(a: string, n = 4) {
  return a.length <= n * 2 + 1 ? a : `${a.slice(0, n)}…${a.slice(-n)}`;
}
