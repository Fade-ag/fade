import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import type { ReactNode } from "react";
import wordmark from "@/components/brand/wordmark.json";
import { countdown, mult, price, shortAddr, usd } from "@/lib/format";
import type { BattleRow } from "@/lib/types";

/** Satori renderer pieces for /api/og/battle/[slug] (1200x630, FADE brand). */

export const OG_SIZE = { width: 1200, height: 630 } as const;

const C = {
  ink: "#07080A",
  ink2: "#111419",
  ink3: "#181C22",
  line: "rgba(255,255,255,0.08)",
  line2: "rgba(255,255,255,0.14)",
  fg: "#F3F4F6",
  mute: "#8B919B",
  dim: "#5B616B",
  ride: "#B8FF2C",
  fade: "#FF2E5B",
  gold: "#F5C542",
  chrome: "#D9DDE3",
};

const DISPLAY = "Archivo Expanded";
const TEXT = "Archivo";
const MONO = "JetBrains Mono";

/** Satori ignores the `inset` shorthand; it reads top / right / bottom / left. */
const edges = (n: number) => ({ top: n, right: n, bottom: n, left: n });

// ---------------------------------------------------------------------------
// Assets (loaded once per instance, lazily)
// ---------------------------------------------------------------------------

type OgFont = { name: string; data: ArrayBuffer; weight: 500 | 600 | 700 | 900; style: "normal" };
let fontsPromise: Promise<OgFont[]> | null = null;

async function readFirst(paths: string[]): Promise<ArrayBuffer> {
  for (const p of paths) {
    try {
      const b = await readFile(p);
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    } catch {
      /* try next */
    }
  }
  throw new Error(`font not found: ${paths[0]?.split("/").pop()}`);
}

/** Archivo Expanded Black/Bold + Archivo SemiBold (src/assets/fonts) and JetBrains Mono woff (@fontsource). */
export function loadOgFonts(): Promise<OgFont[]> {
  if (!fontsPromise) {
    const cwd = process.cwd();
    const asset = (f: string) => [join(cwd, "src/assets/fonts", f), join(cwd, "apps/web/src/assets/fonts", f)];
    const mono = (w: number) => {
      const f = `@fontsource/jetbrains-mono/files/jetbrains-mono-latin-${w}-normal.woff`;
      return [join(cwd, "node_modules", f), join(cwd, "../../node_modules", f)];
    };
    fontsPromise = Promise.all([
      readFirst(asset("ArchivoExpanded-Black.ttf")).then((data) => ({ name: DISPLAY, data, weight: 900 as const, style: "normal" as const })),
      readFirst(asset("ArchivoExpanded-Bold.ttf")).then((data) => ({ name: DISPLAY, data, weight: 700 as const, style: "normal" as const })),
      readFirst(asset("Archivo-SemiBold.ttf")).then((data) => ({ name: TEXT, data, weight: 600 as const, style: "normal" as const })),
      readFirst(mono(500)).then((data) => ({ name: MONO, data, weight: 500 as const, style: "normal" as const })),
      readFirst(mono(700)).then((data) => ({ name: MONO, data, weight: 700 as const, style: "normal" as const })),
    ]).catch((e) => {
      fontsPromise = null;
      throw e;
    });
  }
  return fontsPromise;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

let grain: string | null = null;

/** Seeded film-grain tile (gray+alpha PNG), same every render so cached cards match. */
export function grainTile(size = 160): string {
  if (grain) return grain;
  let s = 0x9e3779b9;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const raw = Buffer.alloc((size * 2 + 1) * size);
  let o = 0;
  for (let y = 0; y < size; y++) {
    raw[o++] = 0;
    for (let x = 0; x < size; x++) {
      raw[o++] = 255;
      raw[o++] = rnd() > 0.7 ? Math.floor(rnd() * 10) : 0;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 4; // gray + alpha
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  grain = `data:image/png;base64,${png.toString("base64")}`;
  return grain;
}

const AVATAR_HOSTS = new Set(["pbs.twimg.com", "abs.twimg.com", "unavatar.io"]);

/** Avatar as a data URI (X CDN / unavatar only, 2.5s, <= 1.5MB, png/jpeg). Null on any problem. */
export async function avatarDataUri(url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || !AVATAR_HOSTS.has(u.hostname)) return null;
    const res = await fetch(u, { signal: AbortSignal.timeout(2_500), redirect: "follow", cache: "no-store" });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > 1_500_000) return null;
    const isPng = buf[0] === 0x89 && buf[1] === 0x50;
    const isJpg = buf[0] === 0xff && buf[1] === 0xd8;
    if (!isPng && !isJpg) return null;
    return `data:image/${isPng ? "png" : "jpeg"};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

const { x1, y1, x2, y2 } = wordmark.bounds;
const WM_W = x2 - x1;
const WM_H = y2 - y1;

function Wordmark({ height, color = C.fg }: { height: number; color?: string }) {
  return (
    <svg width={Math.round((height * WM_W) / WM_H)} height={height} viewBox={`${x1} ${y1} ${WM_W} ${WM_H}`}>
      <path d={wordmark.d} fill={color} />
    </svg>
  );
}

function Label({ children, color = C.mute, size = 15 }: { children: ReactNode; color?: string; size?: number }) {
  return (
    <div style={{ display: "flex", fontFamily: TEXT, fontWeight: 600, fontSize: size, letterSpacing: 2.6, textTransform: "uppercase", color }}>
      {children}
    </div>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        position: "relative",
        backgroundColor: C.ink,
        backgroundImage: `radial-gradient(ellipse 900px 520px at 50% 115%, ${C.ink2}, ${C.ink})`,
        color: C.fg,
        fontFamily: TEXT,
        overflow: "hidden",
      }}
    >
      {children}
      <div
        style={{
          position: "absolute",
          ...edges(0),
          display: "flex",
          backgroundImage: `url(${grainTile()})`,
          backgroundRepeat: "repeat",
          backgroundSize: "160px 160px",
        }}
      />
      <div style={{ position: "absolute", ...edges(14), display: "flex", border: `1px solid ${C.line}`, borderRadius: 18 }} />
    </div>
  );
}

/** Same lime -> crimson ramp as `echoColor` in @/lib/cn, as hex (satori rejects space-separated rgb()). */
function echoHex(t: number): string {
  const a = [184, 255, 44];
  const b = [255, 46, 91];
  const k = Math.min(1, Math.max(0, t));
  return `#${a.map((v, i) => Math.round(v + (b[i]! - v) * k).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * The brand's kinetic echo, frozen: outline copies trailing out behind the main word,
 * shifting lime -> crimson.
 */
function EchoStamp({
  text,
  color,
  size,
  echoes = 5,
  rotate = -8,
  dx = 14,
  dy = 9,
}: {
  text: string;
  color: string;
  size: number;
  echoes?: number;
  rotate?: number;
  dx?: number;
  dy?: number;
}) {
  const word = {
    fontFamily: DISPLAY,
    fontWeight: 900,
    fontSize: size,
    lineHeight: 1,
    letterSpacing: -size * 0.015,
    whiteSpace: "nowrap" as const,
  };
  return (
    <div style={{ display: "flex", position: "relative", paddingRight: echoes * dx, paddingBottom: echoes * dy, transform: `rotate(${rotate}deg)` }}>
      {Array.from({ length: echoes }, (_, k) => echoes - k).map((i) => (
        <div
          key={i}
          style={{
            ...word,
            position: "absolute",
            left: i * dx,
            top: i * dy,
            display: "flex",
            // Satori skips fully transparent text (the stroke too), so the fill is near-zero alpha.
            color: "rgba(255,255,255,0.002)",
            WebkitTextStrokeWidth: Math.max(1.5, 3 - i * 0.3),
            WebkitTextStrokeColor: echoHex((i - 1) / Math.max(1, echoes - 1)),
            opacity: 1 - (i - 1) * 0.14,
          }}
        >
          {text}
        </div>
      ))}
      <div style={{ ...word, display: "flex", position: "relative", color }}>{text}</div>
    </div>
  );
}

function Avatar({ src, handle, size }: { src: string | null; handle: string; size: number }) {
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} width={size} height={size} style={{ borderRadius: size / 2, border: `2px solid ${C.line2}` }} alt="" />;
  }
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: C.ink3,
        border: `2px solid ${C.line2}`,
        fontFamily: DISPLAY,
        fontWeight: 900,
        fontSize: size * 0.42,
        color: C.chrome,
      }}
    >
      {(handle[0] ?? "?").toUpperCase()}
    </div>
  );
}

function StatusPill({ text, tone }: { text: string; tone: "ride" | "chrome" | "fade" }) {
  const color = tone === "ride" ? C.ride : tone === "fade" ? C.fade : C.chrome;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "9px 16px",
        borderRadius: 999,
        border: `1px solid ${C.line2}`,
        backgroundColor: "rgba(255,255,255,0.04)",
      }}
    >
      <div style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color, display: "flex" }} />
      <Label color={C.fg} size={15}>
        {text}
      </Label>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

/** Projected payout per $1 if each side wins: (pot - rake) / side, rake = min(5% pot, losing pool). */
export function projectedMultipliers(ride: number, fade: number) {
  const pot = ride + fade;
  const rideRake = Math.min(pot * 0.05, fade);
  const fadeRake = Math.min(pot * 0.05, ride);
  return { ride: ride > 0 ? (pot - rideRake) / ride : 0, fade: fade > 0 ? (pot - fadeRake) / fade : 0 };
}

function clip(s: string, n: number) {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
}

export function BattleCard({ b, avatar, nowMs }: { b: BattleRow; avatar: string | null; nowMs: number }) {
  const ride = Number(b.ride_pool) || 0;
  const fade = Number(b.fade_pool) || 0;
  const pot = ride + fade;
  const closeMs = Date.parse(b.close_at);
  const expiryMs = Date.parse(b.expiry_at);
  const settled = b.status === "settled";
  const voided = b.status === "void";
  const final = settled || voided;

  let m = projectedMultipliers(ride, fade);
  if (settled) {
    const payout = pot - (Number(b.protocol_fee) || 0) - (Number(b.kol_fee) || 0);
    m = {
      ride: b.outcome === "ride" && ride > 0 ? payout / ride : 0,
      fade: b.outcome === "fade" && fade > 0 ? payout / fade : 0,
    };
  }
  const rideShare = pot > 0 ? ride / pot : 0.5;

  let pill: { text: string; tone: "ride" | "chrome" | "fade" };
  let clock: { label: string; value: string; sub?: string };
  if (settled) {
    pill = { text: "SETTLED", tone: b.outcome === "ride" ? "ride" : "fade" };
    clock = { label: "FINAL", value: b.settle_price !== null ? price(Number(b.settle_price)) : "—" };
  } else if (voided) {
    pill = { text: "VOID", tone: "chrome" };
    clock = { label: "REFUNDED", value: usd(pot, { compact: true }) };
  } else if (nowMs < closeMs) {
    pill = { text: "LIVE", tone: "ride" };
    clock = { label: "ENDS IN", value: countdown((expiryMs - nowMs) / 1000), sub: `BETS CLOSE ${countdown((closeMs - nowMs) / 1000)}` };
  } else if (nowMs < expiryMs) {
    pill = { text: "LOCKED", tone: "chrome" };
    clock = { label: "ENDS IN", value: countdown((expiryMs - nowMs) / 1000), sub: "BETS CLOSED" };
  } else {
    pill = { text: "SETTLING", tone: "chrome" };
    clock = { label: "ENDED", value: "00:00:00" };
  }

  // A rolling house market has no KOL: its line reads 1H BLITZ, and its title is not quoted.
  const rolling = b.battle_type === "ROLLING";
  const handle = rolling ? "1H BLITZ" : b.kol_handle ? `@${b.kol_handle}` : shortAddr(b.creator);
  const stamp = settled
    ? b.outcome === "ride"
      ? { text: "PRINTED", color: C.ride }
      : { text: "GOT REKT", color: C.fade }
    : voided
      ? { text: "VOID", color: C.chrome }
      : null;

  return (
    <Frame>
      <div style={{ position: "absolute", ...edges(0), display: "flex", flexDirection: "column", padding: "50px 64px 52px", opacity: final ? 0.2 : 1 }}>
        {/* header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <Wordmark height={30} />
          <StatusPill text={pill.text} tone={pill.tone} />
        </div>

        {/* body */}
        <div style={{ display: "flex", flex: 1, marginTop: 34 }}>
          <div style={{ display: "flex", flexDirection: "column", flex: 1, paddingRight: 40 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
              <Avatar src={avatar} handle={b.kol_handle ?? b.creator} size={76} />
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", fontFamily: DISPLAY, fontWeight: 700, fontSize: 32, letterSpacing: -0.4 }}>{handle}</div>
                {b.kol_name ? <div style={{ display: "flex", fontSize: 21, color: C.mute }}>{clip(b.kol_name, 40)}</div> : null}
              </div>
            </div>
            {b.call_text ? (
              <div
                style={{
                  display: "flex",
                  marginTop: 26,
                  paddingLeft: 20,
                  borderLeft: `3px solid ${C.line2}`,
                  fontSize: 29,
                  lineHeight: 1.3,
                  color: C.chrome,
                  maxHeight: 76,
                  overflow: "hidden",
                }}
              >
                {rolling ? clip(b.call_text, 120) : `“${clip(b.call_text, 120)}”`}
              </div>
            ) : null}
            {/* Satori aligns "baseline" by box bottom; flex-end + a lift puts ABOVE on the asset's baseline. */}
            <div style={{ display: "flex", alignItems: "flex-end", gap: 18, marginTop: "auto" }}>
              <div style={{ display: "flex", fontFamily: DISPLAY, fontWeight: 900, fontSize: 58, letterSpacing: -1 }}>{b.asset}</div>
              <div style={{ display: "flex", fontFamily: DISPLAY, fontWeight: 700, fontSize: 26, color: C.mute, marginBottom: 10 }}>
                {b.direction === "above" ? "ABOVE" : "BELOW"}
              </div>
              <div style={{ display: "flex", fontFamily: MONO, fontWeight: 700, fontSize: 54, letterSpacing: -1.5 }}>
                {price(Number(b.target_price))}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", width: 330 }}>
            <Label>POT</Label>
            <div style={{ display: "flex", fontFamily: MONO, fontWeight: 700, fontSize: 70, color: C.gold, letterSpacing: -2, marginTop: 6 }}>
              {usd(pot, { compact: pot >= 100_000 })}
            </div>
            <div style={{ display: "flex", marginTop: 26 }}>
              <Label>{clock.label}</Label>
            </div>
            <div style={{ display: "flex", fontFamily: MONO, fontWeight: 700, fontSize: 40, marginTop: 6, letterSpacing: -1 }}>{clock.value}</div>
            {clock.sub ? (
              <div style={{ display: "flex", marginTop: 8 }}>
                <Label color={C.dim} size={13}>
                  {clock.sub}
                </Label>
              </div>
            ) : null}
          </div>
        </div>

        {/* pools */}
        <div style={{ display: "flex", flexDirection: "column", marginTop: 30 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 14 }}>
              <div style={{ display: "flex", fontFamily: DISPLAY, fontWeight: 900, fontSize: 30, color: C.ride }}>RIDE</div>
              <div style={{ display: "flex", fontFamily: MONO, fontWeight: 700, fontSize: 30, color: C.ride }}>{mult(m.ride)}</div>
            </div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 14 }}>
              <div style={{ display: "flex", fontFamily: MONO, fontWeight: 700, fontSize: 30, color: C.fade }}>{mult(m.fade)}</div>
              <div style={{ display: "flex", fontFamily: DISPLAY, fontWeight: 900, fontSize: 30, color: C.fade }}>FADE</div>
            </div>
          </div>
          <div style={{ display: "flex", height: 16, marginTop: 14, gap: 4 }}>
            <div style={{ display: "flex", flexGrow: Math.max(0.02, rideShare), flexBasis: 0, backgroundColor: C.ride, borderRadius: "8px 2px 2px 8px", opacity: ride > 0 ? 1 : 0.18 }} />
            <div style={{ display: "flex", flexGrow: Math.max(0.02, 1 - rideShare), flexBasis: 0, backgroundColor: C.fade, borderRadius: "2px 8px 8px 2px", opacity: fade > 0 ? 1 : 0.18 }} />
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 12, fontFamily: MONO, fontWeight: 500, fontSize: 20, color: C.mute }}>
            <div style={{ display: "flex" }}>{`${usd(ride, { compact: ride >= 100_000 })} · ${b.ride_count} ${b.ride_count === 1 ? "BET" : "BETS"}`}</div>
            <div style={{ display: "flex" }}>{`${b.fade_count} ${b.fade_count === 1 ? "BET" : "BETS"} · ${usd(fade, { compact: fade >= 100_000 })}`}</div>
          </div>
        </div>
      </div>

      {stamp ? (
        <div style={{ position: "absolute", ...edges(0), display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
          <EchoStamp text={stamp.text} color={stamp.color} size={stamp.text.length > 6 ? 150 : 176} />
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 18,
              marginTop: 26,
              padding: "14px 26px",
              borderRadius: 999,
              border: `1px solid ${C.line2}`,
              backgroundColor: "rgba(7,8,10,0.88)",
            }}
          >
            <Label color={C.fg} size={18}>{`${b.asset} ${b.direction === "above" ? "ABOVE" : "BELOW"} ${price(Number(b.target_price))}`}</Label>
            <Label color={C.dim} size={18}>·</Label>
            <Label color={settled ? C.gold : C.chrome} size={18}>{`${clock.label} ${clock.value}`}</Label>
          </div>
        </div>
      ) : null}
    </Frame>
  );
}

export function NotFoundCard({ slug }: { slug: string }) {
  return (
    <Frame>
      <div style={{ position: "absolute", ...edges(0), display: "flex", flexDirection: "column", padding: "50px 64px 52px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <Wordmark height={30} />
          <StatusPill text="NO SIGNAL" tone="fade" />
        </div>
        <div style={{ display: "flex", flex: 1, flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
          <EchoStamp text="NOT FOUND" color={C.fg} size={128} rotate={-6} dx={12} dy={8} />
          <div style={{ display: "flex", marginTop: 34, fontFamily: MONO, fontWeight: 500, fontSize: 24, color: C.mute }}>
            {`/b/${clip(slug, 24)}`}
          </div>
        </div>
        <div style={{ display: "flex", justifyContent: "center" }}>
          <Label color={C.dim}>RIDE OR FADE THE CALL</Label>
        </div>
      </div>
    </Frame>
  );
}
