"use client";

import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { loadWidgets, tweetIdOf } from "@/lib/video/x";

export type TweetStatus = "loading" | "ready" | "gone";

/**
 * The KOL's real post through X's official embed (dark, dnt, no thread, centered).
 * Shows nothing when the post is gone or protected, or when widgets.js can't load.
 *
 * `placeholder="collapse"`: zero height until the post has rendered, then it opens (inline
 * on a page: nothing jumps while it loads). `placeholder="skeleton"`: a quiet block holds
 * the space while it loads (inside a sheet).
 */
export function TweetEmbed({
  id,
  placeholder = "collapse",
  className,
  innerClassName,
  onStatus,
}: {
  id: string;
  placeholder?: "collapse" | "skeleton";
  className?: string;
  /** On the embed's own box (spacing that should collapse with it). */
  innerClassName?: string;
  onStatus?: (status: TweetStatus) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const [state, setState] = useState<{ id: string; status: TweetStatus }>({ id, status: "loading" });
  const status: TweetStatus = state.id === id ? state.status : "loading";

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let live = true;
    const slot = document.createElement("div");
    el.replaceChildren(slot);
    loadWidgets()
      .then((tw) => tw.widgets.createTweet(id, slot, { theme: "dark", dnt: true, conversation: "none", align: "center" }))
      .then((node) => {
        if (live) setState({ id, status: node ? "ready" : "gone" });
      })
      .catch(() => {
        if (live) setState({ id, status: "gone" });
      });
    return () => {
      live = false;
      el.replaceChildren();
    };
  }, [id]);

  useEffect(() => {
    onStatus?.(status);
  }, [status, onStatus]);

  const ready = status === "ready";
  const hold = placeholder === "skeleton" ? 236 : 0;

  return (
    <motion.div
      hidden={status === "gone"}
      className={cn("relative overflow-hidden", className)}
      initial={false}
      animate={{ height: ready ? "auto" : hold }}
      transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 260, damping: 34 }}
      aria-busy={!ready}
    >
      <div
        ref={host}
        className={cn(
          // X's embed page is light-scheme; matching it keeps the iframe canvas transparent (no white corners).
          "transition-opacity duration-300 [&_.twitter-tweet]:my-0! [&_iframe]:[color-scheme:light]",
          ready ? "opacity-100" : "opacity-0",
          innerClassName,
        )}
      />
      {!ready && placeholder === "skeleton" && (
        <div aria-hidden className="absolute inset-0 overflow-hidden rounded-[14px] border border-line bg-ink-2">
          <div className="flex items-center gap-3 p-4">
            <span className="h-10 w-10 rounded-full bg-white/[0.06]" />
            <span className="flex flex-col gap-2">
              <span className="h-2.5 w-28 rounded-full bg-white/[0.07]" />
              <span className="h-2 w-20 rounded-full bg-white/[0.05]" />
            </span>
          </div>
          <div className="flex flex-col gap-2.5 px-4">
            <span className="h-2.5 w-[92%] rounded-full bg-white/[0.06]" />
            <span className="h-2.5 w-[78%] rounded-full bg-white/[0.06]" />
            <span className="h-2.5 w-[64%] rounded-full bg-white/[0.05]" />
          </div>
          <span className="absolute inset-0 animate-pulse bg-[linear-gradient(100deg,transparent_30%,rgb(255_255_255/0.035)_50%,transparent_70%)]" />
        </div>
      )}
    </motion.div>
  );
}

/** Inline under the call on the battle page: opens once the post has rendered, else nothing. */
export function PostInline({ id, url, className }: { id?: string | null; url?: string | null; className?: string }) {
  const postId = id && /^\d{1,25}$/.test(id) ? id : tweetIdOf(url);
  if (!postId) return null;
  return <TweetEmbed id={postId} placeholder="collapse" className={className} innerClassName="pt-4" />;
}
