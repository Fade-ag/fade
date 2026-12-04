"use client";

import { PublicKey } from "@solana/web3.js";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Avatar } from "@/components/app/Avatar";
import { IconClose, IconX, VerifiedTick } from "@/components/app/Icons";
import { Segmented } from "@/components/app/Segmented";
import { Sheet } from "@/components/app/Sheet";
import { FundsButton } from "@/components/battle/BetControls";
import { EchoButton } from "@/components/ui/EchoButton";
import { Num } from "@/components/ui/Num";
import { getFreshIdentityToken } from "@/lib/auth/token";
import { cn } from "@/lib/cn";
import { countdown, price as fmtPrice, usd } from "@/lib/format";
import { fx } from "@/lib/fx";
import { dirSymbol, leader } from "@/lib/data/shape";
import { postBattleMeta, resolveXPost, syncBattle, type ResolvedPost } from "@/lib/hooks/api";
import { markFresh } from "@/lib/hooks/fresh";
import { play } from "@/lib/hooks/sound";
import { usePrices } from "@/lib/hooks/usePrices";
import { toast } from "@/lib/hooks/useToast";
import type { Asset, DirectionName, SideName } from "@/lib/types";
import { txErrorLabel } from "@/lib/wallet/chain";
import { useFadeWallet } from "@/lib/wallet/context";
import { ASSETS, TIMERS, createBattleIxs, newSlug, type TimerLabel } from "@/lib/wallet/sdk";
import type { CreatePreset } from "./CreateContext";
import { decimalsFor, formatPlain, guessCall, parseAmount, priceStep, roundTo } from "./guess";

/**
 * Create Battle: X post (or a custom call) → asset, target, timer → DEPLOY BATTLE.
 * One transaction (create + optional seed bet), then /api/sync + /api/battles/meta,
 * then straight onto the new battle with a burst.
 */

type Mode = "post" | "custom";
type Stage = "idle" | "sign" | "send" | "live";
type PostState = { status: "idle" | "loading" | "bad" } | { status: "ok"; post: ResolvedPost; url: string };

const X_POST = /^(https?:\/\/)?(www\.|mobile\.)?(x|twitter)\.com\/(\w{1,15}|i(\/web)?)\/status(es)?\/\d{5,25}/i;
const HANDLE = /^[A-Za-z0-9_]{1,15}$/;
const CALL_MAX = 200;
const SEEDS = [0, 10, 25, 100, 500] as const;
const MODES = [
  { id: "post" as const, label: "X POST" },
  { id: "custom" as const, label: "CUSTOM" },
];
const DIRECTIONS = [
  { id: "above" as const, label: "ABOVE" },
  { id: "below" as const, label: "BELOW" },
];
const SIDES = [
  { id: "ride" as const, label: "RIDE" },
  { id: "fade" as const, label: "FADE" },
];

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function CreateSheet({
  open,
  onClose,
  preset = null,
}: {
  open: boolean;
  onClose: () => void;
  preset?: CreatePreset | null;
}) {
  const router = useRouter();
  const w = useFadeWallet();
  const prices = usePrices(open ? ASSETS : []);

  const [mode, setMode] = useState<Mode>("post");
  const [url, setUrl] = useState("");
  const [post, setPost] = useState<PostState>({ status: "idle" });
  const [handle, setHandle] = useState("");
  const [callText, setCallText] = useState("");
  const [asset, setAsset] = useState<Asset>("BTC");
  const [direction, setDirection] = useState<DirectionName>("above");
  /** null = follow the live price (rounded, captured once per asset). */
  const [targetText, setTargetText] = useState<string | null>(null);
  const [timer, setTimer] = useState<TimerLabel>("24H");
  const [more, setMore] = useState(false);
  const [seed, setSeed] = useState<number>(0);
  const [seedSide, setSeedSide] = useState<SideName>("ride");
  const [stage, setStage] = useState<Stage>("idle");
  const [fill, setFill] = useState(0);
  const touched = useRef({ asset: false, direction: false, target: false });
  const deployRef = useRef<HTMLDivElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const handleRef = useRef<HTMLInputElement>(null);
  const callRef = useRef<HTMLTextAreaElement>(null);
  const targetRef = useRef<HTMLInputElement>(null);

  // Opened from a market (a CALL IT card, a clip's ticker): start on that asset, once per open.
  const [seenPreset, setSeenPreset] = useState<CreatePreset | null>(null);
  const wanted = open ? preset : null;
  if (wanted !== seenPreset) {
    setSeenPreset(wanted);
    if (wanted?.asset && ASSETS.includes(wanted.asset)) {
      setAsset(wanted.asset);
      setTargetText(null);
    }
  }

  const live = prices[asset]?.price ?? null;

  // Auto target: the live price rounded to 3 significant digits, captured once per asset.
  const [auto, setAuto] = useState<{ asset: Asset; text: string } | null>(null);
  if (live != null && auto?.asset !== asset) {
    const step = priceStep(live);
    setAuto({ asset, text: formatPlain(roundTo(live, step), decimalsFor(step)) });
  }
  const shownTarget = targetText ?? (auto?.asset === asset ? auto.text : "");
  const target = parseAmount(shownTarget);
  const step = priceStep(target ?? live ?? 0) * 5;

  // Resolve the X post as it is pasted.
  const latestPrices = useRef(prices);
  latestPrices.current = prices;
  useEffect(() => {
    const u = url.trim();
    if (mode !== "post" || !X_POST.test(u)) return;
    const ctrl = new AbortController();
    const t = window.setTimeout(async () => {
      setPost({ status: "loading" });
      const resolved = await resolveXPost(u, ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (!resolved) {
        setPost({ status: "bad" });
        play("pop");
        return;
      }
      setPost({ status: "ok", post: resolved, url: u });
      play("whoosh");
      // Read the call: fill whatever the user hasn't set by hand.
      const live = Object.fromEntries(
        Object.entries(latestPrices.current).map(([k, v]) => [k, v?.price ?? 0]),
      ) as Partial<Record<Asset, number>>;
      const g = guessCall(resolved.text, live);
      let filled = false;
      if (g.asset && !touched.current.asset) {
        setAsset(g.asset);
        filled = true;
      }
      if (g.direction && !touched.current.direction) {
        setDirection(g.direction);
        filled = true;
      }
      if (g.target && !touched.current.target && !touched.current.asset) {
        setTargetText(formatPlain(g.target, 6));
        filled = true;
      }
      if (filled) setFill((n) => n + 1);
    }, 280);
    return () => {
      ctrl.abort();
      window.clearTimeout(t);
    };
  }, [url, mode]);

  const postReady = post.status === "ok" && post.url === url.trim();
  const cleanHandle = handle.trim().replace(/^@/, "");
  const seedShort = seed > 0 && w.address != null && (w.usdcBalance ?? 0) < seed;
  const secs = TIMERS.find((t) => t.label === timer)?.seconds ?? 86400;

  const missing: { label: string; focus: () => void } | null =
    mode === "post" && !postReady
      ? { label: post.status === "loading" ? "READING POST" : "PASTE AN X POST", focus: () => urlRef.current?.focus() }
      : mode === "custom" && !HANDLE.test(cleanHandle)
        ? { label: "ADD THE @HANDLE", focus: () => handleRef.current?.focus() }
        : mode === "custom" && !callText.trim()
          ? { label: "ADD THE CALL", focus: () => callRef.current?.focus() }
          : !target || target <= 0
            ? { label: "SET A TARGET", focus: () => targetRef.current?.focus() }
            : null;

  const busy = stage !== "idle";

  const reset = useCallback(() => {
    setUrl("");
    setPost({ status: "idle" });
    setHandle("");
    setCallText("");
    setTargetText(null);
    setAuto(null);
    setSeed(0);
    setMore(false);
    touched.current = { asset: false, direction: false, target: false };
  }, []);

  const deploy = async () => {
    if (busy) return;
    if (missing) {
      play("pop");
      missing.focus();
      return;
    }
    if (!w.enabled) {
      toast("WALLET OFFLINE", "fade");
      return;
    }
    if (!w.authenticated) {
      w.login();
      return;
    }
    if (!w.address) {
      toast("WALLET LOADING");
      return;
    }
    // The call is attached with the identity token (server checks it owns the creator wallet).
    // Checked before signing, so a dead session never costs a transaction.
    const identityToken = await getFreshIdentityToken();
    if (!identityToken) {
      if (!w.ready) {
        toast("WALLET LOADING");
        return;
      }
      toast("LOG IN AGAIN");
      await w.logout();
      w.login();
      return;
    }
    if (seedShort) {
      play("pop");
      toast("NOT ENOUGH tUSDC", "fade");
      return;
    }
    const slug = newSlug();
    const me = new PublicKey(w.address);
    setStage("sign");
    try {
      const ixs = await createBattleIxs({
        slug,
        creator: me,
        asset,
        direction,
        targetPrice: target!,
        durationSecs: secs,
        seed: seed > 0 ? { side: seedSide, amount: seed } : null,
      });
      const signature = await w.sendIxs(ixs, {
        onSigned: () => {
          setStage("send");
          play("whoosh");
        },
      });
      setStage("live");
      play("chip");
      fx.sparksAt(deployRef.current, { tone: "ride", power: 3 });

      // Index it, then attach the KOL + call (allowed for 15 min after creation).
      let row = null;
      for (const ms of [0, 1200, 2500, 4000]) {
        if (ms) await wait(ms);
        row = await syncBattle(slug, w.address, seed > 0 ? signature : null);
        if (row) break;
      }
      const meta = await postBattleMeta(
        mode === "post" ? { slug, tweetUrl: url.trim() } : { slug, handle: cleanHandle.toLowerCase(), callText: callText.trim() },
        // Signing and indexing can outlast the token, so ask again right before the call.
        (await getFreshIdentityToken()) ?? identityToken,
      );
      if (!meta.ok) toast(meta.status === 403 || meta.status === 401 ? "CALL NOT ATTACHED" : "CALL SYNC FAILED", "fade");
      markFresh(slug);
      router.push(`/b/${slug}`);
      onClose();
      reset();
    } catch (e) {
      toast(txErrorLabel(e), "fade");
    } finally {
      setStage("idle");
    }
  };

  const lead = target ? leader(direction, live, target) : null;
  const distance = target && live ? ((target - live) / live) * 100 : null;
  const who = mode === "post" && post.status === "ok" ? post.post.handle : cleanHandle;

  return (
    <Sheet open={open} onClose={onClose} label="New battle">
      <div className="flex flex-col gap-5 px-5 pb-3">
        <div className="flex items-end justify-between gap-3">
          <h2 className="type-display text-[28px] leading-[0.86] text-fg">
            NEW
            <br />
            BATTLE
          </h2>
          <Segmented
            options={MODES}
            value={mode}
            onChange={(m) => {
              setMode(m);
              if (m === "custom" && post.status === "ok" && !handle) {
                setHandle(post.post.handle);
                setCallText(post.post.text.slice(0, CALL_MAX));
              }
            }}
            size="sm"
            ariaLabel="Source"
          />
        </div>

        <AnimatePresence mode="popLayout" initial={false}>
          {mode === "post" ? (
            <motion.div key="post" {...swap} className="flex flex-col gap-2.5">
              <Field label="THE CALL">
                <div
                  className={cn(
                    "flex h-12 items-center gap-2.5 rounded-[14px] bg-white/[0.04] pr-1.5 pl-3.5 ring-1 transition-shadow focus-within:ring-white/25",
                    post.status === "bad" && url.trim() ? "ring-fade/60" : "ring-line",
                  )}
                >
                  <IconX size={14} className="shrink-0 text-mute" />
                  <input
                    ref={urlRef}
                    value={url}
                    onChange={(e) => {
                      setUrl(e.target.value);
                      if (!X_POST.test(e.target.value.trim())) setPost({ status: "idle" });
                    }}
                    placeholder="x.com/…/status/…"
                    inputMode="url"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    aria-label="X post link"
                    className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-dim"
                  />
                  {url ? (
                    <button
                      type="button"
                      aria-label="Clear"
                      onClick={() => {
                        play("click");
                        setUrl("");
                        setPost({ status: "idle" });
                        urlRef.current?.focus();
                      }}
                      className="inline-flex size-9 items-center justify-center rounded-[10px] text-mute hover:text-fg"
                    >
                      <IconClose size={14} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={async () => {
                        play("click");
                        try {
                          const text = await navigator.clipboard.readText();
                          if (text) setUrl(text.trim());
                        } catch {
                          urlRef.current?.focus();
                        }
                      }}
                      className="type-label inline-flex h-9 items-center rounded-[10px] bg-white/[0.06] px-3 text-fg hover:bg-white/10"
                    >
                      PASTE
                    </button>
                  )}
                </div>
              </Field>
              <AnimatePresence mode="popLayout" initial={false}>
                {post.status === "loading" && (
                  <motion.div key="loading" {...pop} className="flex items-center gap-3 rounded-[16px] bg-white/[0.03] p-3.5 ring-1 ring-line">
                    <span className="size-[34px] animate-pulse rounded-full bg-white/[0.06]" />
                    <span className="flex flex-1 flex-col gap-2">
                      <span className="h-2.5 w-1/3 animate-pulse rounded-full bg-white/[0.06]" />
                      <span className="h-2.5 w-4/5 animate-pulse rounded-full bg-white/[0.05]" />
                    </span>
                  </motion.div>
                )}
                {post.status === "bad" && url.trim() && (
                  <motion.div key="bad" {...pop} className="type-label px-1 text-fade">
                    POST NOT FOUND
                  </motion.div>
                )}
                {post.status === "ok" && (
                  <motion.div key={post.post.tweetId} {...pop} className="rounded-[16px] bg-white/[0.03] p-3.5 ring-1 ring-line">
                    <div className="flex items-center gap-2.5">
                      <Avatar url={post.post.avatarUrl} handle={post.post.handle} size={34} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[14px] font-semibold text-fg">{post.post.name ?? `@${post.post.handle}`}</span>
                          <VerifiedTick size={13} className="shrink-0" />
                        </div>
                        <span className="num block truncate text-[11px] text-mute">@{post.post.handle}</span>
                      </div>
                    </div>
                    <p className="mt-2.5 line-clamp-3 text-[14px] leading-[1.38] whitespace-pre-line text-fg/90">{post.post.text}</p>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          ) : (
            <motion.div key="custom" {...swap} className="flex flex-col gap-2.5">
              <Field label="THE CALL">
                <div className="flex h-12 items-center rounded-[14px] bg-white/[0.04] pl-3.5 ring-1 ring-line focus-within:ring-white/25">
                  <span className="num text-[15px] text-mute">@</span>
                  <input
                    ref={handleRef}
                    value={handle}
                    onChange={(e) => setHandle(e.target.value.replace(/[^A-Za-z0-9_@]/g, "").slice(0, 16))}
                    placeholder="handle"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    aria-label="KOL X handle"
                    className="h-full min-w-0 flex-1 bg-transparent pl-0.5 text-[15px] text-fg outline-none placeholder:text-dim"
                  />
                </div>
              </Field>
              <div className="relative">
                <textarea
                  ref={callRef}
                  value={callText}
                  onChange={(e) => setCallText(e.target.value.slice(0, CALL_MAX))}
                  rows={2}
                  placeholder="BTC to 120k by friday"
                  aria-label="The call"
                  className="block w-full resize-none rounded-[14px] bg-white/[0.04] px-3.5 py-3 pr-14 text-[15px] leading-[1.35] text-fg ring-1 ring-line outline-none placeholder:text-dim focus:ring-white/25"
                  onBlur={() => {
                    if (!callText.trim()) return;
                    const live = Object.fromEntries(ASSETS.map((a) => [a, prices[a]?.price ?? 0])) as Partial<Record<Asset, number>>;
                    const g = guessCall(callText, live);
                    let filled = false;
                    if (g.asset && !touched.current.asset && g.asset !== asset) {
                      setAsset(g.asset);
                      filled = true;
                    }
                    if (g.direction && !touched.current.direction && g.direction !== direction) {
                      setDirection(g.direction);
                      filled = true;
                    }
                    if (g.target && !touched.current.target) {
                      setTargetText(formatPlain(g.target, 6));
                      filled = true;
                    }
                    if (filled) setFill((n) => n + 1);
                  }}
                />
                <Num
                  value={CALL_MAX - callText.length}
                  format="int"
                  className={cn("absolute right-3.5 bottom-3 text-[11px]", CALL_MAX - callText.length < 20 ? "text-fade" : "text-dim")}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <Field label="ASSET">
          <PillRow
            items={ASSETS.map((a) => ({
              id: a,
              label: a,
              sub: prices[a] ? <Num value={prices[a]!.price} format="price" className="text-[10px]" /> : <span className="text-[10px]">—</span>,
            }))}
            value={asset}
            onChange={(a) => {
              touched.current.asset = true;
              setAsset(a);
              if (!touched.current.target) setTargetText(null);
            }}
          />
        </Field>

        <Field
          label="TARGET"
          aside={
            distance != null ? (
              <span className="flex items-center gap-2">
                <span className="type-label">NOW</span>
                <Num value={live!} format="price" className="text-[11px] text-fg" />
                <Num
                  value={distance}
                  format="pct"
                  className={cn("text-[11px]", lead === "ride" ? "text-ride" : lead === "fade" ? "text-fade" : "text-mute")}
                />
              </span>
            ) : null
          }
        >
          <motion.div
            key={fill}
            initial={fill ? { scale: 0.97 } : false}
            animate={{ scale: 1 }}
            transition={{ type: "spring", stiffness: 520, damping: 22 }}
            className="flex flex-col gap-2"
          >
            <PillRow
              items={DIRECTIONS}
              value={direction}
              onChange={(d) => {
                touched.current.direction = true;
                setDirection(d);
              }}
            />
            <div className="flex h-16 items-center gap-2 rounded-[16px] bg-white/[0.04] px-2 ring-1 ring-line focus-within:ring-white/25">
              <Nudge
                label="Lower target"
                sign={-1}
                onStep={(n) => {
                  touched.current.target = true;
                  const base = parseAmount(shownTarget) ?? live ?? 0;
                  const next = Math.max(step / 5, roundTo(base + n * step, step / 5));
                  setTargetText(formatPlain(next, decimalsFor(step / 5)));
                }}
              />
              <label className="flex h-full min-w-0 flex-1 cursor-text items-center justify-center gap-1.5">
                <span className="type-display shrink-0 text-[16px] text-mute">{dirSymbol(direction)}</span>
                <span className="num shrink-0 text-[24px] text-mute">$</span>
                {/* auto-width input: an invisible twin sizes the grid cell */}
                <span className="inline-grid min-w-0 items-center">
                  <span aria-hidden className="num invisible col-start-1 row-start-1 text-[28px] tracking-[-0.02em] whitespace-pre">
                    {shownTarget || "0"}
                  </span>
                  <input
                    ref={targetRef}
                    value={shownTarget}
                    onChange={(e) => {
                      touched.current.target = true;
                      setTargetText(e.target.value.replace(/[^\d.,kKmM]/g, ""));
                    }}
                    inputMode="decimal"
                    size={1}
                    placeholder="0"
                    aria-label="Target price in USD"
                    className="num col-start-1 row-start-1 w-full min-w-[1ch] bg-transparent p-0 text-[28px] tracking-[-0.02em] text-fg outline-none placeholder:text-dim"
                  />
                </span>
              </label>
              <Nudge
                label="Raise target"
                sign={1}
                onStep={(n) => {
                  touched.current.target = true;
                  const base = parseAmount(shownTarget) ?? live ?? 0;
                  const next = roundTo(base + n * step, step / 5);
                  setTargetText(formatPlain(next, decimalsFor(step / 5)));
                }}
              />
            </div>
          </motion.div>
        </Field>

        <Field
          label="TIMER"
          aside={
            <span className="flex items-center gap-2">
              <span className="type-label">BETS CLOSE</span>
              <span className="num text-[11px] text-fg">{countdown(secs * 0.8)}</span>
            </span>
          }
        >
          <PillRow items={TIMERS.map((t) => ({ id: t.label, label: t.label }))} value={timer} onChange={setTimer} />
        </Field>

        <div className="flex flex-col">
          <button
            type="button"
            aria-expanded={more}
            onClick={() => {
              play("click");
              setMore((v) => !v);
            }}
            className="flex h-10 items-center justify-between rounded-[12px] text-left"
          >
            <span className="type-label">SEED</span>
            <motion.span animate={{ rotate: more ? 45 : 0 }} transition={{ type: "spring", stiffness: 500, damping: 30 }} className="text-mute">
              <svg width={14} height={14} viewBox="0 0 14 14" aria-hidden>
                <path d="M7 1v12M1 7h12" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" />
              </svg>
            </motion.span>
          </button>
          <AnimatePresence initial={false}>
            {more && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ type: "spring", stiffness: 420, damping: 40 }}
                className="overflow-hidden"
              >
                <div className="flex flex-col gap-4 pt-1.5 pb-1">
                  <Field
                    label="SEED THE POT"
                    aside={
                      seed > 0 ? (
                        <Segmented options={SIDES} value={seedSide} onChange={setSeedSide} size="sm" ariaLabel="Seed side" />
                      ) : null
                    }
                  >
                    <PillRow
                      items={SEEDS.map((s) => ({ id: String(s), label: s === 0 ? "NONE" : usd(s), mono: s !== 0 }))}
                      value={String(seed)}
                      onChange={(v) => setSeed(Number(v))}
                    />
                  </Field>
                  {seedShort && <FundsButton size="sm" />}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="flex flex-col gap-3 pt-1">
          <AnimatePresence initial={false}>
            {target && target > 0 ? (
              <motion.div
                key="summary"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="type-display flex min-w-0 items-baseline gap-2 text-[15px] leading-none"
              >
                {who && <span className="truncate text-mute">@{who}</span>}
                <span className="shrink-0 text-fg">
                  {asset} {dirSymbol(direction)} {fmtPrice(target)}
                </span>
                <span className="shrink-0 text-dim">{timer}</span>
              </motion.div>
            ) : null}
          </AnimatePresence>
          <div ref={deployRef}>
            <EchoButton
              tone={missing ? "ghost" : "chrome"}
              size="xl"
              className="w-full"
              onClick={() => void deploy()}
              aria-busy={busy}
              echoLabel="DEPLOY BATTLE"
            >
              {stage === "sign"
                ? "SIGN IN WALLET"
                : stage === "send"
                  ? "DEPLOYING"
                  : stage === "live"
                    ? "GOING LIVE"
                    : (missing?.label ?? "DEPLOY BATTLE")}
            </EchoButton>
          </div>
        </div>
      </div>
    </Sheet>
  );
}

const swap = {
  initial: { opacity: 0, x: 12 },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: -12 },
  transition: { type: "spring" as const, stiffness: 520, damping: 40 },
};

const pop = {
  initial: { opacity: 0, y: 8, scale: 0.98 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -4, scale: 0.98 },
  transition: { type: "spring" as const, stiffness: 520, damping: 36 },
};

function Field({ label, aside, children }: { label: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-h-5 items-center justify-between gap-3">
        <span className="type-label">{label}</span>
        {aside}
      </div>
      {children}
    </div>
  );
}

/** Equal-width pills with a springing chrome thumb (assets, timers, seed). */
function PillRow<T extends string>({
  items,
  value,
  onChange,
}: {
  items: { id: T; label: string; sub?: ReactNode; mono?: boolean }[];
  value: T;
  onChange: (id: T) => void;
}) {
  const id = useId();
  return (
    <div
      role="radiogroup"
      className="grid gap-1 rounded-[14px] bg-white/[0.04] p-1 ring-1 ring-line"
      style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
    >
      {items.map((it) => {
        const active = it.id === value;
        return (
          <button
            key={it.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => {
              if (active) return;
              play("tick");
              onChange(it.id);
            }}
            className={cn(
              "relative flex flex-col items-center justify-center rounded-[10px] transition-colors",
              it.sub ? "h-12" : "h-10",
              active ? "text-ink" : "text-mute hover:text-fg",
            )}
          >
            {active && (
              <motion.span
                layoutId={`pill-${id}`}
                className="absolute inset-0 rounded-[10px] bg-[linear-gradient(180deg,#ffffff_0%,#e3e6eb_55%,#c6cbd3_100%)] shadow-[inset_0_1px_0_#fff,0_6px_16px_-8px_rgb(255_255_255/0.55)]"
                transition={{ type: "spring", stiffness: 560, damping: 36 }}
              />
            )}
            <span className={cn("relative", it.mono ? "num text-[13px] font-medium" : "type-display text-[12px] tracking-[0.04em]")}>
              {it.label}
            </span>
            {it.sub && <span className={cn("relative mt-0.5 leading-none", active ? "text-ink/60" : "text-dim")}>{it.sub}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** − / + that repeats (and speeds up) while held. */
function Nudge({ sign, label, onStep }: { sign: 1 | -1; label: string; onStep: (n: number) => void }) {
  const timer = useRef<number | null>(null);
  const stop = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);
  const start = () => {
    stop();
    let n = 0;
    const tick = () => {
      n += 1;
      onStep(sign);
      play("tick");
      timer.current = window.setTimeout(tick, n === 1 ? 380 : Math.max(45, 120 - n * 6));
    };
    tick();
  };
  return (
    <motion.button
      type="button"
      aria-label={label}
      whileTap={{ scale: 0.9 }}
      onPointerDown={(e) => {
        e.preventDefault();
        start();
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onStep(sign);
          play("tick");
        }
      }}
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-white/[0.06] text-fg ring-1 ring-line hover:bg-white/10"
    >
      <svg width={14} height={14} viewBox="0 0 14 14" aria-hidden>
        <path d={sign > 0 ? "M7 1v12M1 7h12" : "M1 7h12"} stroke="currentColor" strokeWidth={2} strokeLinecap="round" />
      </svg>
    </motion.button>
  );
}
