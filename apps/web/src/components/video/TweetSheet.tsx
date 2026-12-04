"use client";

import { useCallback, useState, type SyntheticEvent } from "react";
import { IconExternal, IconX } from "@/components/app/Icons";
import { Sheet } from "@/components/app/Sheet";
import { EchoButton } from "@/components/ui/EchoButton";
import { cn } from "@/lib/cn";
import { play } from "@/lib/hooks/sound";
import { tweetHref, tweetIdOf } from "@/lib/video/x";
import { TweetEmbed } from "./TweetEmbed";

const EXTERNAL = { target: "_blank", rel: "noreferrer" } as object;

/**
 * The KOL's post in a sheet: X's official embed, then OPEN ON X (outside the embed, never
 * on top of it). The embed loads only while the sheet is open.
 */
export function TweetSheet({
  open,
  onClose,
  id,
  url,
}: {
  open: boolean;
  onClose: () => void;
  id: string;
  /** The stored post URL; OPEN ON X falls back to x.com/i/status/<id>. */
  url?: string | null;
}) {
  return (
    <Sheet open={open} onClose={onClose} label="Post on X">
      <div className="px-4 pb-2">
        <div className="flex items-center gap-2 text-mute">
          <IconX size={11} />
          <span className="type-label">POST ON X</span>
        </div>
        {open && <TweetEmbed id={id} placeholder="skeleton" className="mt-3" />}
        <EchoButton tone="ghost" size="md" href={tweetHref(id, url)} echoLabel="OPEN ON X" className="mt-4 w-full" {...EXTERNAL}>
          OPEN ON X
          <IconExternal size={14} />
        </EchoButton>
      </div>
    </Sheet>
  );
}

/** Stops sheet gestures from reaching a parent (React events cross the portal): the reel stack's drag. */
const contain = (e: SyntheticEvent) => e.stopPropagation();

/**
 * The X glyph on `KolLine`: same 11px glyph and box as before (a wider invisible hit area),
 * now opening the post in a sheet instead of leaving the app. Renders nothing without a post.
 */
export function XPostButton({ url, className }: { url: string | null | undefined; className?: string }) {
  const id = tweetIdOf(url);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  if (!id) return null;
  return (
    <span className="contents" onPointerDown={contain} onClick={contain}>
      <button
        type="button"
        onClick={() => {
          play("click");
          setOpen(true);
        }}
        aria-label="Original post on X"
        aria-haspopup="dialog"
        className={cn("relative text-dim hover:text-fg before:absolute before:-inset-2.5 before:content-['']", className)}
      >
        <IconX size={11} />
      </button>
      <TweetSheet open={open} onClose={close} id={id} url={url} />
    </span>
  );
}
