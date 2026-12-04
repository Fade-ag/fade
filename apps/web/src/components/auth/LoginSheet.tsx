"use client";

import { useLoginWithEmail, useLoginWithOAuth, useLoginWithSiws, useModalStatus, usePrivy } from "@privy-io/react-auth";
import { useStandardWallets, type SolanaStandardWallet } from "@privy-io/react-auth/solana";
import {
  AnimatePresence,
  animate,
  motion,
  useDragControls,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type Transition,
} from "motion/react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { EchoButton } from "@/components/ui/EchoButton";
import { authErrorLabel, looksLikeEmail, type AuthStep } from "@/lib/auth/errors";
import { goldBurst, sound } from "@/lib/auth/feedback";
import { clearOAuthMark, markOAuthStart, PROVIDER_LABEL, readOAuthReturn, type OAuthPick } from "@/lib/auth/oauth";
import { closeLogin, isLoginOpen, openLogin, useLoginOpen } from "@/lib/auth/store";
import { useSolanaWalletOnLogin } from "@/lib/auth/useSolanaWalletOnLogin";
import {
  isInjected,
  isMobileDevice,
  toBase64,
  WALLET_LABEL,
  WALLET_NAME,
  WALLET_PICKS,
  walletBrowseLink,
  walletInstallLink,
  type WalletPick,
} from "@/lib/auth/wallets";
import { cn } from "@/lib/cn";
import { CodeCells, type CodeStatus } from "./CodeCells";
import { EchoMark } from "./EchoMark";
import { GlyphArrowOut, GlyphClose, GlyphDots, GlyphGoogle, GlyphMail, GlyphX } from "./glyphs";
import { YoureIn } from "./YoureIn";
import { AUTH_CSS, PRIVY_SKIN_CSS } from "./styles";

/** pick = method buttons + email row · code = 6-slot code · oauth = X/Google round trip · siws = 1-tap wallet · wallet = Privy's picker is up */
type View = "pick" | "code" | "oauth" | "siws" | "wallet";
type Fail = { label: string; at: AuthStep; n: number; tone?: "note" };
type OAuthLeg = { provider: OAuthPick; leg: "out" | "back" };
/** open = handing off to the wallet app · connect = wallet popup · sign = SIWS signature · verify = Privy login */
type WalletLeg = { pick: WalletPick; step: "open" | "connect" | "sign" | "verify" };
/** connect = injected, 1 tap · app = phone, opens the wallet app · get = desktop, download page */
type WalletMode = "connect" | "app" | "get";

function findWallet(list: SolanaStandardWallet[], pick: WalletPick) {
  return list.find((w) => w.name === WALLET_NAME[pick] && !!w.features["standard:connect"]);
}

const RESEND_SECS = 30;
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';
const SHAKE = [0, -11, 10, -7, 6, -3, 0];

/**
 * FADE sign-in, wallet-first. Phantom / Solflare are 1 tap (connect + SIWS right here; on a
 * phone without the wallet injected, the page opens in the wallet app and Privy finishes
 * there). Then X, Google, more wallets (Privy's skinned picker), and the email code.
 * Bottom sheet on phones (drag down to dismiss), centered card on desktop.
 * Mounted once inside <PrivyProvider>; open it with openLogin() from @/lib/auth/store.
 */
export function LoginSheet() {
  // Headless sign-in skips Privy's create-on-login screen, so the Solana wallet is made here.
  useSolanaWalletOnLogin();
  const open = useLoginOpen();
  const privy = usePrivy();
  const { isOpen: privyModalOpen } = useModalStatus();
  const { sendCode, loginWithCode } = useLoginWithEmail();
  const { initOAuth, state: oauthState } = useLoginWithOAuth();
  const { generateSiwsMessage, loginWithSiws } = useLoginWithSiws();
  const { wallets: standardWallets } = useStandardWallets();
  const [mobileDevice] = useState(isMobileDevice);
  const reduce = useReducedMotion() ?? false;
  const desktop = useMedia("(min-width: 768px)");

  // The return leg of an X / Google redirect our sheet started: reopen in the connecting state.
  const [returning] = useState(readOAuthReturn);
  const [view, setView] = useState<View>(returning ? "oauth" : "pick");
  const [oauth, setOauth] = useState<OAuthLeg | null>(returning ? { provider: returning, leg: "back" } : null);
  const [done, setDone] = useState(false);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"send" | "verify" | null>(null);
  const [fail, setFail] = useState<Fail | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(0);
  const [burst, setBurst] = useState(0);
  const [walletLeg, setWalletLeg] = useState<WalletLeg | null>(null);
  const siwsRun = useRef(0);

  const ids = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const titleId = `${ids}-title`;
  const emailId = `${ids}-email`;
  const codeId = `${ids}-code`;
  const failId = `${ids}-fail`;

  const panel = useRef<HTMLDivElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const codeBar = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const socials = useRef<HTMLDivElement>(null);
  const doneRef = useRef(false);
  const viewRef = useRef(view);
  const walletSeen = useRef(false);
  const oauthBaseline = useRef(oauthState);
  const closeTimer = useRef(0);
  const failTimer = useRef(0);

  useEffect(() => {
    viewRef.current = view;
  });

  const visible = open && (view !== "wallet" || done);
  const authed = privy.ready && privy.authenticated;

  // ---------------------------------------------------------------- feedback

  const flashFail = useCallback(
    (label: string, at: AuthStep) => {
      setFail({ label, at, n: Date.now() });
      window.clearTimeout(failTimer.current);
      failTimer.current = window.setTimeout(() => setFail(null), 2600);
      const target = at === "social" ? socials.current : slot.current;
      if (target && !reduce) animate(target, { x: SHAKE }, { duration: 0.44, ease: "easeOut" });
    },
    [reduce],
  );

  /** Neutral (lime) tag on the buttons: a hint, not an error. */
  const flashNote = useCallback((label: string) => {
    setFail({ label, at: "social", n: Date.now(), tone: "note" });
    window.clearTimeout(failTimer.current);
    failTimer.current = window.setTimeout(() => setFail(null), 4200);
  }, []);

  const celebrate = useCallback(
    (from?: Element | null) => {
      if (doneRef.current) return;
      doneRef.current = true;
      clearOAuthMark();
      window.clearTimeout(failTimer.current);
      setFail(null);
      setDone(true);
      setBurst((b) => b + 1);
      sound("rankup");
      if (from) goldBurst(from, 2);
      window.clearTimeout(closeTimer.current);
      closeTimer.current = window.setTimeout(() => closeLogin(), reduce ? 1200 : 1700);
    },
    [reduce],
  );

  const onSlam = useCallback((el: HTMLElement) => goldBurst(el, 2), []);

  const requestClose = useCallback(() => {
    if (doneRef.current) return;
    siwsRun.current++; // a wallet approval that lands after closing does not sign in
    sound("swipe", -1);
    closeLogin();
  }, []);

  // ---------------------------------------------------------------- lifecycle

  // OAuth return leg: open straight into "connecting".
  useEffect(() => {
    if (returning) openLogin();
  }, [returning]);

  // Opening sound (needs a prior gesture; the OAuth return leg stays quiet).
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open && !wasOpen.current) sound("whoosh");
    wasOpen.current = open;
  }, [open]);

  // Any login that lands while the sheet is engaged ends in the YOU'RE IN finish.
  const wasAuthed = useRef(authed);
  useEffect(() => {
    const was = wasAuthed.current;
    wasAuthed.current = authed;
    if (!authed || was) return;
    if (isLoginOpen() || viewRef.current === "oauth") celebrate(viewRef.current === "code" ? codeBar.current : null);
  }, [authed, celebrate]);

  // Already signed in (another tab, restored session): nothing to do here.
  useEffect(() => {
    if (open && authed && !doneRef.current) closeLogin();
  }, [open, authed]);

  // OAuth failed (denied, expired state...): back to the buttons with a label.
  useEffect(() => {
    if (view !== "oauth" || oauthState === oauthBaseline.current || oauthState.status !== "error") return;
    clearOAuthMark();
    setView("pick");
    setOauth(null);
    flashFail(authErrorLabel(oauthState.error, "social"), "social");
  }, [view, oauthState, flashFail]);

  // Back/forward cache restored the page mid-redirect: unstick the connecting state.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted || viewRef.current !== "oauth") return;
      clearOAuthMark();
      setView("pick");
      setOauth(null);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  // Wallet: Privy's picker is up. If it closes without a login, bring our card back.
  useEffect(() => {
    if (view !== "wallet" || done) return;
    if (privyModalOpen) {
      walletSeen.current = true;
      return;
    }
    if (walletSeen.current && !privy.authenticated) {
      walletSeen.current = false;
      setView("pick");
    }
  }, [view, done, privyModalOpen, privy.authenticated]);

  useEffect(() => {
    if (view !== "wallet") return;
    const t = window.setTimeout(() => {
      if (walletSeen.current || doneRef.current) return;
      setView("pick");
      flashFail("TRY AGAIN", "social");
    }, 4000);
    return () => window.clearTimeout(t);
  }, [view, flashFail]);

  // Resend countdown (send() sets the start, so the first frame already reads the full count).
  useEffect(() => {
    if (view !== "code") return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [view, resendAt]);

  useEffect(
    () => () => {
      window.clearTimeout(closeTimer.current);
      window.clearTimeout(failTimer.current);
    },
    [],
  );

  // Fresh state once the sheet has fully left (not when it only steps aside for the wallet picker).
  const resetAfterExit = useCallback(() => {
    if (isLoginOpen()) return;
    doneRef.current = false;
    setDone(false);
    setView("pick");
    setOauth(null);
    setWalletLeg(null);
    setCode("");
    setBusy(null);
    setFail(null);
  }, []);

  // Whatever opened the sheet gets focus back, even after a detour through the wallet picker.
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    opener.current = open ? (opener.current ?? (document.activeElement as HTMLElement | null)) : null;
  }, [open]);

  // Focus: trap inside, Esc closes, restore on close.
  useEffect(() => {
    if (!visible) return;
    const prev = opener.current ?? (document.activeElement as HTMLElement | null);
    const onKey = (e: KeyboardEvent) => {
      const root = panel.current;
      if (!root) return;
      if (e.key === "Escape") {
        e.preventDefault();
        requestClose();
        return;
      }
      if (e.key !== "Tab") return;
      const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const inside = root.contains(document.activeElement);
      if (e.shiftKey && (!inside || document.activeElement === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || document.activeElement === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    const focusIn = () => {
      const root = panel.current;
      if (!root || root.contains(document.activeElement)) return;
      const target =
        viewRef.current === "code" ? codeInput.current : root.querySelector<HTMLElement>("[data-autofocus]") ?? root;
      target?.focus({ preventScroll: true });
    };
    // Focus that lands behind the sheet (Privy's picker restores it on close) comes back in.
    const onFocusIn = (e: FocusEvent) => {
      if (!panel.current?.contains(e.target as Node)) focusIn();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    const t = window.setTimeout(focusIn, 80);
    const html = document.documentElement;
    const prevOverflow = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      window.clearTimeout(t);
      html.style.overflow = prevOverflow;
      if (prev && prev.isConnected) prev.focus({ preventScroll: true });
    };
  }, [visible, requestClose]);

  // A wallet or OAuth detour unmounts the tapped button: when the buttons come back (after the exit
  // animation), focus comes back to the first one instead of falling to <body>.
  useEffect(() => {
    if (!visible || view !== "pick") return;
    const t = window.setTimeout(() => {
      const root = panel.current;
      const at = document.activeElement;
      if (!root || (at && at !== root && root.contains(at))) return;
      root.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true });
    }, 260);
    return () => window.clearTimeout(t);
  }, [visible, view]);

  // ---------------------------------------------------------------- actions

  const startOAuth = async (provider: OAuthPick) => {
    setFail(null);
    oauthBaseline.current = oauthState;
    setOauth({ provider, leg: "out" });
    setView("oauth");
    setBurst((b) => b + 1);
    markOAuthStart(provider);
    try {
      await initOAuth({ provider });
    } catch (e) {
      clearOAuthMark();
      setView("pick");
      setOauth(null);
      flashFail(authErrorLabel(e, "social"), "social");
    }
  };

  const startWallet = () => {
    setFail(null);
    walletSeen.current = false;
    setView("wallet");
    privy.login({ loginMethods: ["wallet"], walletChainType: "solana-only" });
  };

  const walletMode = (pick: WalletPick): WalletMode =>
    findWallet(standardWallets, pick) || isInjected(pick) ? "connect" : mobileDevice ? "app" : "get";

  /** Injected wallet: connect, sign the SIWS message, log in. The auth effect does the finish. */
  const connectWallet = async (pick: WalletPick, wallet: SolanaStandardWallet) => {
    const run = ++siwsRun.current;
    const live = () => run === siwsRun.current;
    setFail(null);
    setWalletLeg({ pick, step: "connect" });
    setView("siws");
    setBurst((b) => b + 1);
    try {
      const connect = wallet.features["standard:connect"];
      const signer = wallet.features["solana:signMessage"];
      if (!connect || !signer) throw new Error("Wallet cannot sign in");
      const { accounts } = await connect.connect();
      const account = accounts[0];
      if (!account) throw new Error("No wallet account");
      if (!live()) return;
      setWalletLeg({ pick, step: "sign" });
      const message = await generateSiwsMessage({ address: account.address });
      const [signed] = await signer.signMessage({ account, message: new TextEncoder().encode(message) });
      if (!live()) return;
      if (!signed) throw new Error("No signature");
      setWalletLeg({ pick, step: "verify" });
      await loginWithSiws({
        message,
        signature: toBase64(signed.signature),
        walletClientType: pick,
        connectorType: "solana_adapter",
      });
    } catch (e) {
      if (!live()) return;
      setView("pick");
      setWalletLeg(null);
      flashFail(authErrorLabel(e, "social"), "social");
    }
  };

  const startWalletPick = (pick: WalletPick) => {
    const wallet = findWallet(standardWallets, pick);
    if (wallet) return void connectWallet(pick, wallet);
    // Injected but not registered with Privy yet: its picker sorts it out.
    if (isInjected(pick)) return startWallet();
    setFail(null);
    if (mobileDevice) {
      // Same-tab universal link (keeps the tap's user gesture). If the app opens, Safari stays here.
      const run = ++siwsRun.current;
      setWalletLeg({ pick, step: "open" });
      setView("siws");
      window.location.assign(walletBrowseLink(pick));
      window.setTimeout(() => {
        if (run !== siwsRun.current) return;
        setView("pick");
        setWalletLeg(null);
      }, 3500);
      return;
    }
    window.open(walletInstallLink(pick), "_blank", "noopener,noreferrer");
    flashNote("INSTALL, THEN RELOAD");
  };

  const cancelWallet = () => {
    siwsRun.current++;
    setView("pick");
    setWalletLeg(null);
  };

  const send = async (again = false) => {
    if (busy) return;
    const v = email.trim();
    if (!looksLikeEmail(v)) {
      flashFail("CHECK EMAIL", "email");
      emailInput.current?.focus();
      return;
    }
    setBusy("send");
    setFail(null);
    try {
      await sendCode({ email: v });
      setCode("");
      const sentAt = Date.now();
      setNow(sentAt);
      setResendAt(sentAt + RESEND_SECS * 1000);
      setView("code");
      if (!again) setBurst((b) => b + 1);
      sound("pop");
      window.setTimeout(() => codeInput.current?.focus({ preventScroll: true }), 260);
    } catch (e) {
      flashFail(authErrorLabel(e, again ? "code" : "email"), again ? "code" : "email");
    } finally {
      setBusy(null);
    }
  };

  const verify = async (c: string) => {
    if (busy) return;
    setBusy("verify");
    setFail(null);
    try {
      await loginWithCode({ code: c });
      celebrate(codeBar.current);
    } catch (e) {
      setBusy(null);
      sound("rekt");
      flashFail(authErrorLabel(e, "code"), "code");
      window.setTimeout(() => {
        setCode("");
        codeInput.current?.focus({ preventScroll: true });
      }, 450);
    }
  };

  const changeEmail = () => {
    setView("pick");
    setCode("");
    setFail(null);
    window.setTimeout(() => emailInput.current?.focus({ preventScroll: true }), 240);
  };

  // ---------------------------------------------------------------- render

  const drag = useDragControls();
  const dragY = useMotionValue(0);
  const dim = useTransform(dragY, [0, 360], [1, 0.2]);
  // A drag-dismiss leaves its offset behind: every open starts from rest (full dim + blur).
  useLayoutEffect(() => {
    if (visible) dragY.set(0);
  }, [visible, dragY]);
  const kb = useKeyboardInset(visible && !desktop);

  const headline =
    view === "code"
      ? "ENTER THE CODE."
      : view === "oauth"
        ? oauth?.leg === "out"
          ? "HOLD TIGHT."
          : "ALMOST IN."
        : view === "siws"
          ? walletLeg?.step === "sign" || walletLeg?.step === "verify"
            ? "ALMOST IN."
            : "HOLD TIGHT."
          : "PICK YOUR SIDE.";
  const left = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const codeStatus: CodeStatus = done ? "success" : busy === "verify" ? "verifying" : fail?.at === "code" ? "error" : "idle";
  const emailOk = looksLikeEmail(email);
  const locked = done || busy !== null;
  const showSocials = view === "pick" || view === "wallet";
  const showSlot = view !== "oauth" && view !== "siws";

  const spring: Transition = reduce ? { duration: 0.16 } : { type: "spring", stiffness: 430, damping: 38, mass: 0.9 };
  const cardSpring: Transition = reduce ? { duration: 0.16 } : { type: "spring", stiffness: 340, damping: 30, mass: 0.95 };
  const item = {
    hidden: reduce ? { opacity: 0 } : { opacity: 0, y: 14, filter: "blur(6px)" },
    show: { opacity: 1, y: 0, filter: "blur(0px)", transition: reduce ? { duration: 0.12 } : { type: "spring" as const, stiffness: 420, damping: 32 } },
  };

  const card = (
    <motion.div
      ref={panel}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      className={cn(
        "fa-grain relative isolate w-full outline-none",
        desktop ? "max-w-[440px] rounded-[30px]" : "max-h-[calc(100dvh-env(safe-area-inset-top)-10px)] overflow-y-auto overscroll-contain rounded-t-[30px]",
      )}
      style={{
        background:
          "radial-gradient(90% 55% at 50% -12%, rgb(255 255 255 / 0.075), transparent 62%), radial-gradient(55% 38% at 12% 0%, rgb(184 255 44 / 0.11), transparent 72%), radial-gradient(55% 38% at 88% 0%, rgb(255 46 91 / 0.1), transparent 72%), linear-gradient(180deg, rgb(18 21 27 / 0.9), rgb(8 9 12 / 0.94))",
        backdropFilter: "blur(24px) saturate(150%)",
        WebkitBackdropFilter: "blur(24px) saturate(150%)",
        boxShadow:
          "0 50px 120px -40px rgb(0 0 0 / 0.95), -50px -30px 110px -70px rgb(184 255 44 / 0.55), 50px 40px 110px -70px rgb(255 46 91 / 0.5), inset 0 1px 0 rgb(255 255 255 / 0.07)",
        transformPerspective: 1100,
      }}
      initial={desktop ? (reduce ? { opacity: 0 } : { opacity: 0, y: 30, scale: 0.93, rotateX: 16 }) : { y: "100%" }}
      animate={desktop ? { opacity: 1, y: 0, scale: 1, rotateX: 0 } : { y: 0 }}
      exit={desktop ? (reduce ? { opacity: 0 } : { opacity: 0, y: 18, scale: 0.96, transition: { duration: 0.2 } }) : { y: "100%", transition: { type: "spring", stiffness: 420, damping: 42 } }}
      transition={cardSpring}
      drag={desktop || done ? false : "y"}
      dragListener={false}
      dragControls={drag}
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={{ top: 0.04, bottom: 0.85 }}
      onDrag={(_, info) => dragY.set(Math.max(0, info.offset.y))}
      onDragEnd={(_, info) => {
        if (info.offset.y > 120 || info.velocity.y > 700) requestClose();
        else animate(dragY, 0, { duration: 0.25 });
      }}
    >
      <div aria-hidden className="fa-ring">
        <i />
      </div>
      <span aria-hidden className="pointer-events-none absolute inset-x-12 top-0 h-px bg-[linear-gradient(90deg,transparent,rgb(255_255_255/0.75),transparent)]" />

      <button
        type="button"
        aria-label="Close"
        onClick={requestClose}
        className="absolute top-3.5 right-3.5 z-30 inline-flex size-9 items-center justify-center rounded-full border border-white/[0.07] bg-white/[0.035] text-mute transition-colors hover:bg-white/[0.08] hover:text-fg"
      >
        <GlyphClose size={15} />
      </button>

      <motion.div
        className={cn("relative", desktop ? "px-8 pt-6 pb-7" : "px-5 pt-1 pb-[max(env(safe-area-inset-bottom),18px)]")}
        initial="hidden"
        animate="show"
        variants={{ show: { transition: { staggerChildren: reduce ? 0 : 0.045, delayChildren: reduce ? 0 : 0.06 } } }}
      >
        <motion.div
          animate={done ? { opacity: 0.16, filter: "blur(3px)" } : { opacity: 1, filter: "blur(0px)" }}
          transition={{ duration: reduce ? 0.1 : 0.35 }}
        >
          {/* Header doubles as the drag handle on phones. */}
          <div
            className={cn(!desktop && "cursor-grab touch-none select-none active:cursor-grabbing")}
            onPointerDown={(e) => {
              if (!desktop && !done) drag.start(e);
            }}
          >
            {!desktop && (
              <div className="flex h-6 items-center justify-center">
                <span className="h-1 w-11 rounded-full bg-white/20" />
              </div>
            )}
            <motion.div variants={item} className={cn("flex justify-center", desktop ? "-mt-1" : "-mt-1")}>
              <EchoMark burstKey={burst} reduce={reduce} className={desktop ? "w-[300px]" : "w-[262px]"} />
            </motion.div>
          </div>

          <motion.h2 variants={item} id={titleId} className={cn("relative overflow-hidden text-center", desktop ? "-mt-2 h-[36px]" : "-mt-2 h-[32px]")}>
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={headline}
                className={cn(
                  "type-display absolute inset-x-0 top-0 block text-fg [word-spacing:0.16em]",
                  desktop ? "text-[29px] leading-[36px]" : "text-[25px] leading-[32px]",
                )}
                initial={reduce ? { opacity: 0 } : { y: "105%", opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={reduce ? { opacity: 0 } : { y: "-105%", opacity: 0 }}
                transition={spring}
              >
                <Headline text={headline} />
              </motion.span>
            </AnimatePresence>
          </motion.h2>

          <motion.div variants={item} className="mt-3 flex h-5 items-center justify-center">
            {view === "code" ? (
              <p className="flex min-w-0 items-center gap-2">
                <span className="type-label shrink-0 text-[10px]">SENT TO</span>
                <span className="num min-w-0 max-w-[200px] truncate text-[12px] text-fg">{email.trim()}</span>
                <button type="button" onClick={changeEmail} disabled={busy === "verify" || done} className="type-label shrink-0 rounded-full px-1.5 py-1 text-[10px] text-ride hover:text-fg disabled:opacity-40">
                  CHANGE
                </button>
              </p>
            ) : (
              <p className="num flex items-center gap-2 text-[11px] tracking-[0.18em] text-mute">
                <span className="relative flex size-1.5">
                  <span className="absolute inset-0 animate-[ping_1.8s_cubic-bezier(0,0,0.2,1)_infinite] rounded-full bg-ride/70" />
                  <span className="relative size-1.5 rounded-full bg-ride shadow-[0_0_8px_rgb(184_255_44/0.9)]" />
                </span>
                DEVNET · TEST USDC
              </p>
            )}
          </motion.div>

          <motion.div variants={item} className={desktop ? "mt-7" : "mt-6"}>
            <AutoHeight reduce={reduce}>
              <AnimatePresence mode="popLayout" initial={false}>
                {showSocials && (
                  <motion.div
                    key="socials"
                    ref={socials}
                    className="relative"
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -14, scale: 0.97, transition: { duration: 0.18 } }}
                    transition={spring}
                  >
                    <AnimatePresence>{fail?.at === "social" && <FailTag id={failId} label={fail.label} tone={fail.tone} />}</AnimatePresence>
                    {/* Wallet-first: 1-tap Phantom / Solflare, then X, Google, more wallets. */}
                    <div className="grid grid-cols-2 gap-2.5">
                      {WALLET_PICKS.map((pick, i) => (
                        <WalletButton
                          key={pick}
                          pick={pick}
                          wallet={findWallet(standardWallets, pick)}
                          mode={walletMode(pick)}
                          autoFocus={i === 0}
                          disabled={locked}
                          onClick={() => startWalletPick(pick)}
                        />
                      ))}
                    </div>
                    <div className="mt-2.5 grid grid-cols-3 gap-2.5">
                      <EchoButton tone="ghost" size="md" className="w-full" echoLabel="" aria-label="Continue with X" disabled={locked} onClick={() => void startOAuth("twitter")}>
                        <GlyphX size={17} />
                      </EchoButton>
                      <EchoButton tone="ghost" size="md" className="w-full" echoLabel="" aria-label="Continue with Google" disabled={locked} onClick={() => void startOAuth("google")}>
                        <GlyphGoogle size={17} className="text-chrome" />
                      </EchoButton>
                      <EchoButton tone="ghost" size="md" className="w-full" echoLabel="" aria-label="More wallets" disabled={locked} onClick={startWallet}>
                        <GlyphDots size={20} className="text-chrome" />
                      </EchoButton>
                    </div>
                    <div aria-hidden className="flex items-center gap-3 py-5">
                      <span className="h-px flex-1 bg-[linear-gradient(90deg,transparent,rgb(255_255_255/0.13))]" />
                      <span className="type-label text-[10px] text-dim">OR</span>
                      <span className="h-px flex-1 bg-[linear-gradient(90deg,rgb(255_255_255/0.13),transparent)]" />
                    </div>
                  </motion.div>
                )}

                {view === "oauth" && oauth && (
                  <motion.div
                    key="oauth"
                    initial={{ opacity: 0, scale: 0.94 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.15 } }}
                    transition={spring}
                  >
                    <Connecting
                      mark={oauth.provider === "twitter" ? <GlyphX size={26} /> : <GlyphGoogle size={24} />}
                      status={`${oauth.leg === "out" ? "OPENING" : "CONNECTING"} ${PROVIDER_LABEL[oauth.provider]}`}
                      onCancel={requestClose}
                      cancelHidden={oauth.leg === "out"}
                    />
                  </motion.div>
                )}

                {view === "siws" && walletLeg && (
                  <motion.div
                    key="siws"
                    initial={{ opacity: 0, scale: 0.94 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.15 } }}
                    transition={spring}
                  >
                    <Connecting
                      mark={<WalletMark wallet={findWallet(standardWallets, walletLeg.pick)} size={34} />}
                      status={
                        walletLeg.step === "verify"
                          ? "SIGNING IN"
                          : `${walletLeg.step === "sign" ? "APPROVE IN" : "OPENING"} ${WALLET_LABEL[walletLeg.pick]}`
                      }
                      onCancel={cancelWallet}
                    />
                  </motion.div>
                )}

                {showSlot && (
                  <motion.div key="slot" layout="position" transition={spring} className="relative">
                    <div ref={slot} className="relative">
                      <AnimatePresence>
                        {(fail?.at === "email" || fail?.at === "code") && <FailTag id={failId} label={fail.label} />}
                      </AnimatePresence>
                      <AnimatePresence mode="popLayout" initial={false}>
                        {view === "code" ? (
                          <motion.div
                            key="code"
                            ref={codeBar}
                            initial={reduce ? { opacity: 0 } : { opacity: 0, scaleX: 0.9, filter: "blur(6px)" }}
                            animate={{ opacity: 1, scaleX: 1, filter: "blur(0px)" }}
                            exit={{ opacity: 0, transition: { duration: 0.14 } }}
                            transition={spring}
                          >
                            <CodeCells
                              id={codeId}
                              value={code}
                              onChange={setCode}
                              onComplete={(c) => void verify(c)}
                              status={codeStatus}
                              inputRef={codeInput}
                              describedBy={fail?.at === "code" ? failId : undefined}
                              reduce={reduce}
                            />
                          </motion.div>
                        ) : (
                          <motion.form
                            key="email"
                            noValidate
                            onSubmit={(e) => {
                              e.preventDefault();
                              void send();
                            }}
                            initial={reduce ? { opacity: 0 } : { opacity: 0, filter: "blur(6px)" }}
                            animate={{ opacity: 1, filter: "blur(0px)" }}
                            exit={reduce ? { opacity: 0 } : { opacity: 0, scaleX: 1.04, filter: "blur(6px)", transition: { duration: 0.16 } }}
                            transition={spring}
                          >
                            <EmailRow
                              id={emailId}
                              inputRef={emailInput}
                              value={email}
                              onChange={(v) => {
                                setEmail(v);
                                if (fail?.at === "email") setFail(null);
                              }}
                              ok={emailOk}
                              sending={busy === "send"}
                              disabled={locked && busy !== "send"}
                              error={fail?.at === "email"}
                              describedBy={fail?.at === "email" ? failId : undefined}
                            />
                          </motion.form>
                        )}
                      </AnimatePresence>
                    </div>

                    {view === "code" && (
                      <div className="mt-3 flex h-8 items-center justify-center">
                        <button
                          type="button"
                          onClick={() => void send(true)}
                          disabled={left > 0 || busy !== null || done}
                          className="type-label inline-flex h-8 items-center gap-2 rounded-full px-3 text-[10px] transition-colors hover:bg-white/5 hover:text-fg disabled:pointer-events-none"
                        >
                          {busy === "send" ? (
                            <Dots />
                          ) : (
                            <>
                              RESEND
                              {left > 0 && <span className="num tracking-normal text-dim">0:{String(left).padStart(2, "0")}</span>}
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </AutoHeight>
          </motion.div>

          <motion.p variants={item} className={cn("num text-center text-[10px] tracking-[0.24em] text-dim", desktop ? "mt-6" : "mt-5")}>
            SECURED BY PRIVY
          </motion.p>
        </motion.div>
      </motion.div>

      <AnimatePresence>{done && <YoureIn key="in" reduce={reduce} onSlam={onSlam} />}</AnimatePresence>
    </motion.div>
  );

  return (
    <>
      <style href="fade-auth" precedence="default">
        {AUTH_CSS}
      </style>
      <style href="fade-privy-skin" precedence="default">
        {PRIVY_SKIN_CSS}
      </style>
      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence onExitComplete={resetAfterExit}>
            {visible && (
              <motion.div
                key="fade-login"
                className={cn("fixed inset-0 z-[83] flex justify-center", desktop ? "items-center p-6" : "items-end")}
                style={{ paddingBottom: desktop ? undefined : kb }}
                initial={{ opacity: 1 }}
                exit={{ opacity: 1 }}
              >
                <motion.div
                  aria-hidden
                  className="absolute inset-0"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, transition: { duration: 0.25 } }}
                  transition={{ duration: reduce ? 0.1 : 0.3 }}
                  onClick={requestClose}
                >
                  <motion.div
                    className="fa-grain absolute inset-0 bg-[rgb(5_6_8/0.66)] backdrop-blur-[10px]"
                    style={{
                      opacity: dim,
                      backgroundImage:
                        "radial-gradient(70% 60% at 50% 45%, rgb(0 0 0 / 0) 30%, rgb(0 0 0 / 0.55) 100%)",
                    }}
                  />
                </motion.div>
                {card}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}

/** Last word outlined, like the hero's "OR FADE IT." */
function Headline({ text }: { text: string }) {
  const cut = text.lastIndexOf(" ");
  if (cut < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, cut + 1)}
      <span className="text-transparent [-webkit-text-stroke:1.5px_var(--color-ride)]">{text.slice(cut + 1)}</span>
    </>
  );
}

function EmailRow({
  id,
  inputRef,
  value,
  onChange,
  ok,
  sending,
  disabled,
  error,
  describedBy,
}: {
  id: string;
  inputRef: React.RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (v: string) => void;
  ok: boolean;
  sending: boolean;
  disabled: boolean;
  error: boolean;
  describedBy?: string;
}) {
  const [focus, setFocus] = useState(false);
  return (
    <div
      className={cn(
        "flex h-14 items-center gap-2.5 rounded-[16px] border bg-ink/60 pr-1.5 pl-4 transition-[border-color,box-shadow] duration-200",
        error
          ? "border-fade/70 shadow-[0_0_0_1px_rgb(255_46_91/0.3)]"
          : focus
            ? "border-white/20 shadow-[0_0_0_1px_rgb(184_255_44/0.14),0_16px_44px_-22px_rgb(184_255_44/0.45)]"
            : "border-white/10",
      )}
    >
      <GlyphMail size={18} className={cn("shrink-0 transition-colors", focus ? "text-fg" : "text-dim")} />
      <label htmlFor={id} className="sr-only">
        Email
      </label>
      <input
        ref={inputRef}
        id={id}
        name="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        placeholder="you@email.com"
        value={value}
        disabled={disabled}
        aria-invalid={error || undefined}
        aria-describedby={describedBy}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        className="num h-full min-w-0 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-dim md:text-[14px]"
        style={{ fontSize: 16 }}
      />
      <motion.button
        type="submit"
        disabled={sending || disabled}
        whileTap={{ scale: 0.95 }}
        transition={{ type: "spring", stiffness: 650, damping: 30 }}
        onPointerDown={() => sound("click")}
        className={cn(
          "type-display inline-flex h-11 shrink-0 items-center justify-center rounded-[12px] px-4 text-[12px] tracking-[0.03em] transition-[background-color,color,box-shadow] duration-200",
          ok
            ? "bg-ride text-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.6),inset_0_-2px_0_rgb(0_0_0/0.15),0_10px_26px_-12px_rgb(184_255_44/0.8)]"
            : "bg-white/[0.06] text-mute",
        )}
      >
        {sending ? <Dots dark={ok} /> : "SEND CODE"}
      </motion.button>
    </div>
  );
}

function Connecting({
  mark,
  status,
  onCancel,
  cancelHidden = false,
}: {
  mark: ReactNode;
  status: string;
  onCancel: () => void;
  cancelHidden?: boolean;
}) {
  return (
    <div className="flex flex-col items-center pt-1 pb-2">
      <div className="relative size-[84px] rounded-full">
        <div aria-hidden className="fa-ring fa-ring-fast" style={{ padding: 2 }}>
          <i />
        </div>
        <span className="absolute inset-[9px] flex items-center justify-center rounded-full bg-[linear-gradient(180deg,#ffffff_0%,#e6e9ee_45%,#c3c8d0_100%)] text-ink shadow-[inset_0_1px_0_#fff,inset_0_-3px_0_rgb(0_0_0/0.18),0_16px_40px_-14px_rgb(255_255_255/0.4)]">
          {mark}
        </span>
      </div>
      <p className="type-label mt-5 flex items-center gap-2 text-fg" role="status">
        {status}
        <Dots />
      </p>
      <button
        type="button"
        onClick={onCancel}
        className={cn(
          "type-label mt-4 h-9 rounded-full px-4 text-[10px] transition-colors hover:bg-white/5 hover:text-fg",
          cancelHidden && "invisible",
        )}
      >
        CANCEL
      </button>
    </div>
  );
}

/** Wallet's own icon when it is injected; otherwise the "leaves this page" arrow. */
function WalletMark({ wallet, size }: { wallet?: SolanaStandardWallet; size: number }) {
  if (!wallet?.icon) return <GlyphArrowOut size={Math.round(size * 0.62)} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- the wallet's own data: URI icon
    <img src={wallet.icon} alt="" aria-hidden width={size} height={size} className="shrink-0 rounded-[28%]" style={{ width: size, height: size }} />
  );
}

function WalletButton({
  pick,
  wallet,
  mode,
  autoFocus,
  disabled,
  onClick,
}: {
  pick: WalletPick;
  wallet?: SolanaStandardWallet;
  mode: WalletMode;
  autoFocus: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const name = WALLET_NAME[pick];
  const label = WALLET_LABEL[pick];
  return (
    <EchoButton
      tone="chrome"
      size="lg"
      className="w-full"
      echoLabel={label}
      aria-label={mode === "connect" ? `Continue with ${name}` : mode === "app" ? `Open in ${name}` : `Get ${name}`}
      data-autofocus={autoFocus ? "" : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {wallet?.icon && <WalletMark wallet={wallet} size={20} />}
      {label}
      {mode !== "connect" && <GlyphArrowOut size={11} className="shrink-0 opacity-55" />}
    </EchoButton>
  );
}

function FailTag({ id, label, tone }: { id: string; label: string; tone?: "note" }) {
  return (
    <motion.span
      id={id}
      role={tone ? "status" : "alert"}
      className={cn(
        "type-label pointer-events-none absolute -top-2.5 right-3 z-20 rounded-full px-2.5 py-[5px] text-[10px]",
        tone
          ? "bg-ride text-ink shadow-[0_10px_26px_-8px_rgb(184_255_44/0.8)]"
          : "bg-fade text-white shadow-[0_10px_26px_-8px_rgb(255_46_91/0.9)]",
      )}
      initial={{ opacity: 0, y: 6, scale: 0.85 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -4, scale: 0.95, transition: { duration: 0.15 } }}
      transition={{ type: "spring", stiffness: 600, damping: 28 }}
    >
      {label}
    </motion.span>
  );
}

function Dots({ dark = false }: { dark?: boolean }) {
  return (
    <span aria-hidden className="inline-flex items-center gap-[3px]">
      {[0, 1, 2].map((i) => (
        <span key={i} className={cn("fa-dot size-[5px] rounded-full", dark ? "bg-ink" : "bg-current")} style={{ animationDelay: `${i * 0.14}s` }} />
      ))}
    </span>
  );
}

/** Animates its height to whatever its content measures (content swaps stay smooth). */
function AutoHeight({ children, reduce }: { children: ReactNode; reduce: boolean }) {
  const inner = useRef<HTMLDivElement>(null);
  const [h, setH] = useState<number | "auto">("auto");
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <motion.div
      initial={false}
      animate={{ height: h }}
      transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 380, damping: 36 }}
    >
      <div ref={inner} className="relative">
        {children}
      </div>
    </motion.div>
  );
}

function useMedia(query: string) {
  const [match, setMatch] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const sync = () => setMatch(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [query]);
  return match;
}

/** Height of the on-screen keyboard (visual viewport shrink), so the sheet rides above it. */
function useKeyboardInset(active: boolean) {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!active || !vv) return;
    const sync = () => setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    sync();
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    return () => {
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
      setInset(0);
    };
  }, [active]);
  return inset;
}
