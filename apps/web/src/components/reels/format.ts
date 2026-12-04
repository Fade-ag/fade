/** Small display helpers for reels. */

/** "CLOSES DEC 9" (US Eastern, Kalshi's clock); within a day "CLOSES 7:00 PM". */
export function closeLabel(iso: string | null | undefined, now = Date.now()): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const tz = "America/New_York";
  if (t - now < 20 * 3600_000 && t > now) {
    return `CLOSES ${new Date(t).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).toUpperCase()} ET`;
  }
  const d = new Date(t).toLocaleDateString("en-US", { timeZone: tz, month: "short", day: "numeric" }).toUpperCase();
  const y = new Date(t).toLocaleDateString("en-US", { timeZone: tz, year: "numeric" });
  const thisYear = new Date(now).toLocaleDateString("en-US", { timeZone: tz, year: "numeric" });
  return `CLOSES ${d}${y !== thisYear ? ` ${y}` : ""}`;
}

/** 18149519 -> "18.1M", 432736 -> "433K". */
export function compactCount(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(a >= 1e10 ? 0 : 1)}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(a >= 1e7 ? 1 : 2).replace(/\.?0+$/, "")}M`;
  if (a >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(Math.round(n));
}
