"use client";

import { useState } from "react";
import { cn } from "@/lib/cn";
import { avatarSrc } from "@/lib/data/shape";

/** KOL avatar: X image with a hairline ring; falls back to a monogram. */
export function Avatar({
  url,
  handle,
  size = 40,
  big = false,
  className,
}: {
  url: string | null | undefined;
  handle: string | null | undefined;
  size?: number;
  big?: boolean;
  className?: string;
}) {
  const src = avatarSrc(url, handle, big);
  const [failed, setFailed] = useState<string | null>(null);
  const showImg = src && failed !== src;
  const letter = (handle ?? "?").replace(/^@/, "").slice(0, 1).toUpperCase();

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-ink-3 ring-1 ring-line-2",
        className,
      )}
      style={{ width: size, height: size }}
    >
      {showImg ? (
        // eslint-disable-next-line @next/next/no-img-element -- arbitrary avatar hosts; tiny images
        <img
          src={src}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(src)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="type-display text-mute" style={{ fontSize: size * 0.42 }}>
          {letter}
        </span>
      )}
    </span>
  );
}
