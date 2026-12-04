"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Sheet } from "@/components/app/Sheet";
import { EchoButton } from "@/components/ui/EchoButton";
import { cn } from "@/lib/cn";
import { who } from "@/lib/live/shape";
import type { ChatMessage } from "@/lib/live/types";
import { useBattleSides, type SideStake } from "@/lib/live/useBets";
import { CHAT_MAX, useChat, type ChatError } from "@/lib/live/useChat";
import { usePresence } from "@/lib/live/usePresence";

/**
 * Battle chat (slug) or lobby chat (slug null).
 * - overlay: stream-style bubbles floating up over a reel; tap opens the full chat in a sheet.
 *   The parent positions it (absolute, e.g. bottom-left above the dock).
 * - panel: full list + composer (signing in through Privy to post).
 * `active` = on screen (others' new lines pop only then).
 */
export function ChatPanel({
  slug,
  variant = "panel",
  active = true,
  className,
}: {
  slug: string | null;
  variant?: "overlay" | "panel";
  active?: boolean;
  className?: string;
}) {
  return variant === "overlay" ? (
    <Overlay slug={slug} active={active} className={className} />
  ) : (
    <Panel slug={slug} active={active} className={className} />
  );
}

// ---------------------------------------------------------------------------
// shared bits
// ---------------------------------------------------------------------------

const SIDE_NAME: Record<"ride" | "fade", string> = { ride: "text-ride", fade: "text-fade" };

function Name({ m, sides, me }: { m: ChatMessage; sides: Map<string, SideStake>; me: string | null }) {
  const side = sides.get(m.author_wallet)?.side;
  return (
    <span
      className={cn(
        "num shrink-0 text-[11.5px] font-semibold tracking-[0.02em]",
        side ? SIDE_NAME[side] : m.author_wallet === me ? "text-fg" : "text-chrome/70",
      )}
    >
      {who(m.author_wallet, m.author_handle)}
    </span>
  );
}

const ERROR_LABEL: Record<ChatError, string> = {
  auth: "SIGN IN AGAIN",
  slow: "SLOW DOWN",
  empty: "LINKS GET STRIPPED",
  offline: "CHAT OFFLINE",
  failed: "DIDN'T SEND",
};

// ---------------------------------------------------------------------------
// panel
// ---------------------------------------------------------------------------

function Panel({ slug, active, className, tall }: { slug: string | null; active: boolean; className?: string; tall?: boolean }) {
  const chat = useChat(slug, { active });
  const sides = useBattleSides(slug);
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const onScroll = useCallback(() => {
    const el = list.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 72;
  }, []);

  const lastId = chat.messages[chat.messages.length - 1]?.id ?? 0;
  useLayoutEffect(() => {
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lastId]);

  return (
    <section aria-label={slug ? "Battle chat" : "Lobby chat"} className={cn("glass flex flex-col overflow-hidden rounded-card", className)}>
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-4">
        <span className="type-label text-fg">{slug ? "CHAT" : "LOBBY"}</span>
        {slug ? (
          chat.status === "ready" &&
          chat.messages.length > 0 && <span className="num text-[11px] text-dim">{chat.messages.length}</span>
        ) : (
          <Online />
        )}
      </header>

      <div
        ref={list}
        onScroll={onScroll}
        className={cn("min-h-0 overflow-y-auto overscroll-contain px-4 py-3", tall ? "h-[min(58dvh,560px)]" : "h-[320px]")}
      >
        {/* No empty-state banner: an empty or offline chat is just an empty list. */}
        {chat.messages.length > 0 && (
          <ol className="flex flex-col gap-2">
            {chat.messages.map((m) => (
              <li key={m.id} className="flex min-w-0 items-baseline gap-2 text-[14px] leading-[1.35]">
                <Name m={m} sides={sides} me={chat.me} />
                <span className="min-w-0 break-words text-fg/90">{m.body}</span>
              </li>
            ))}
          </ol>
        )}
      </div>

      <Composer slug={slug} chat={chat} />
    </section>
  );
}

/** Everyone on the app right now (every app page counts its tab in the lobby: OnlineTracker). */
function Online() {
  const n = usePresence(null);
  if (n == null) return null;
  return (
    <span className="num ml-auto inline-flex items-center gap-1.5 text-[11px] tracking-[0.04em] text-dim">
      <span aria-hidden className="size-1.5 rounded-full bg-ride shadow-[0_0_8px_rgb(184_255_44/0.8)]" />
      {n} ONLINE
    </span>
  );
}

function Composer({ slug, chat }: { slug: string | null; chat: ReturnType<typeof useChat> }) {
  const [text, setText] = useState("");
  const [flash, setFlash] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    if (flashTimer.current) clearTimeout(flashTimer.current);
  }, []);

  const show = (label: string) => {
    setFlash(label);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 2400);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (chat.sending || !text.trim()) return;
    const r = await chat.send(text);
    if (r.ok) {
      setText("");
      input.current?.focus();
    } else {
      show(ERROR_LABEL[r.error]);
      if (r.error === "empty") setText("");
    }
  };

  if (chat.status === "offline") return null;

  if (!chat.canPost) {
    return (
      <div className="flex h-14 shrink-0 items-center justify-center border-t border-line px-3">
        {chat.canLogin ? (
          <EchoButton tone="ghost" size="sm" onClick={chat.login} className="w-full">
            SIGN IN TO CHAT
          </EchoButton>
        ) : (
          <span className="type-label">READ ONLY</span>
        )}
      </div>
    );
  }

  const left = CHAT_MAX - [...text].length;
  return (
    <form onSubmit={submit} className="relative flex h-14 shrink-0 items-center gap-2 border-t border-line pr-2 pl-4">
      <label htmlFor={`chat-${slug ?? "lobby"}`} className="sr-only">
        Message
      </label>
      <input
        id={`chat-${slug ?? "lobby"}`}
        ref={input}
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={CHAT_MAX}
        enterKeyHint="send"
        autoComplete="off"
        placeholder={slug ? "TALK YOUR BOOK" : "CHAT WITH EVERYONE"}
        className="h-10 min-w-0 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-[11px] placeholder:font-semibold placeholder:tracking-[0.14em] placeholder:text-dim"
      />
      {left <= 20 && <span className={cn("num text-[11px]", left <= 5 ? "text-fade" : "text-dim")}>{left}</span>}
      <EchoButton tone="chrome" size="sm" type="submit" disabled={chat.sending || !text.trim()}>
        SEND
      </EchoButton>
      <AnimatePresence>
        {flash && (
          <motion.span
            key={flash}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="type-label pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 rounded-full bg-ink-2 px-3 py-1.5 text-fg ring-1 ring-line-2"
          >
            {flash}
          </motion.span>
        )}
      </AnimatePresence>
    </form>
  );
}

// ---------------------------------------------------------------------------
// overlay
// ---------------------------------------------------------------------------

const BUBBLES = 5;

function Overlay({ slug, active, className }: { slug: string | null; active: boolean; className?: string }) {
  const chat = useChat(slug, { active });
  const sides = useBattleSides(slug);
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);
  const recent = chat.messages.slice(-BUBBLES);

  return (
    <>
      <div className={cn("pointer-events-none flex flex-col items-start gap-1.5", className)}>
        <ol
          className="flex w-full flex-col items-start gap-1.5 [mask-image:linear-gradient(to_bottom,transparent,black_38%)]"
          aria-live="polite"
        >
          <AnimatePresence initial={false}>
            {recent.map((m, i) => (
              <motion.li
                key={m.id}
                layout={!reduce}
                initial={reduce ? { opacity: 0 } : { opacity: 0, y: 18, scale: 0.92 }}
                animate={{ opacity: 0.55 + (0.45 * (i + 1)) / recent.length, y: 0, scale: 1 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, y: -14, transition: { duration: 0.25 } }}
                transition={{ type: "spring", stiffness: 420, damping: 32 }}
                className="max-w-full"
              >
                <button
                  type="button"
                  onClick={() => setOpen(true)}
                  className="pointer-events-auto flex max-w-full items-baseline gap-2 rounded-2xl bg-ink/55 px-3 py-1.5 text-left ring-1 ring-white/[0.06] backdrop-blur-md"
                >
                  <Name m={m} sides={sides} me={chat.me} />
                  <span className="line-clamp-2 min-w-0 text-[13.5px] leading-[1.3] text-fg/90">{m.body}</span>
                </button>
              </motion.li>
            ))}
          </AnimatePresence>
        </ol>
        {chat.status !== "offline" && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="type-label pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full bg-ink/55 px-3 text-fg ring-1 ring-white/[0.08] backdrop-blur-md"
          >
            <svg width={14} height={14} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.75} aria-hidden>
              <path d="M4 4.5h12a1.5 1.5 0 0 1 1.5 1.5v6.5A1.5 1.5 0 0 1 16 14H9l-4 3v-3H4a1.5 1.5 0 0 1-1.5-1.5V6A1.5 1.5 0 0 1 4 4.5Z" strokeLinejoin="round" />
            </svg>
            CHAT
          </button>
        )}
      </div>
      <Sheet open={open} onClose={() => setOpen(false)} label={slug ? "Battle chat" : "Lobby chat"}>
        <div className="px-3 pb-2">
          <Panel slug={slug} active={active} tall className="border-0 bg-transparent shadow-none" />
        </div>
      </Sheet>
    </>
  );
}
