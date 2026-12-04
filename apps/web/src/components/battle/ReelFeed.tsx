"use client";

import { AnimatePresence, motion } from "motion/react";
import { useCallback, useMemo, useState } from "react";
import { ChatPanel, ReelStack } from "@/components/app/kit";
import { Segmented } from "@/components/app/Segmented";
import { CreateButton } from "@/components/create/CreateButton";
import { KalshiReel } from "@/components/reels/KalshiReel";
import { TagChip } from "@/components/reels/TagChip";
import { LiveNewsReel } from "@/components/video/LiveNewsReel";
import { VideoReel } from "@/components/video/VideoReel";
import { cn, echoColor } from "@/lib/cn";
import { FEED_FILTERS, type FeedFilter } from "@/lib/data/shape";
import { play } from "@/lib/hooks/sound";
import { useLiveBattles } from "@/lib/hooks/useLiveBattle";
import { useMedia, WIDE } from "@/lib/hooks/useMedia";
import { battlesForTag, composeFeed, type FeedItem } from "@/lib/reels/feed";
import type { ReelsResponse } from "@/lib/reels/types";
import { useReels } from "@/lib/reels/useReels";
import type { BattleRow } from "@/lib/types";
import { useVideoFeed, weaveVideos } from "@/lib/video/useVideoFeed";
import { Reel } from "./Reel";

const NO_REELS: ReelsResponse = { reels: [], tag: null, matched: false };

/**
 * /app: full-screen vertical reels (ReelStack), filter pill on top, chat rail on desktop.
 * Battles are pinned first, then Kalshi market reels in rank order, lapping forever.
 * `reels.tag` (/app?tag=NVDA) narrows both to the tag; with no match the feed stays whole.
 */
export function ReelFeed({ initial, initialFilter, reels: initialReels = NO_REELS }: { initial: BattleRow[]; initialFilter: FeedFilter; reels?: ReelsResponse }) {
  const { filter, choose, list, fresh, accept, reload } = useLiveBattles(initial, initialFilter);
  const { reels, tag, matched } = useReels(initialReels);
  const wide = useMedia(WIDE);
  const [activeIndex, setActiveIndex] = useState(0);
  const [laps, setLaps] = useState(1);
  const videoFeed = useVideoFeed();

  const tagBattles = useMemo(() => battlesForTag(list, tag), [list, tag]);
  const tagOn = !!tag && (matched || tagBattles.length > 0);
  const battles = tagOn ? tagBattles : list;
  const shownReels = useMemo(() => (tagOn && !matched ? [] : reels), [tagOn, matched, reels]);
  // LIVE NEWS right after the pinned battles, then a clip after every 2 Kalshi reels (none on a tag view).
  const items: FeedItem[] = useMemo(
    () => weaveVideos(composeFeed(battles, shownReels, laps), tagOn ? null : videoFeed),
    [battles, shownReels, laps, tagOn, videoFeed],
  );

  const onActive = useCallback(
    (i: number) => {
      setActiveIndex(i);
      // Near the end: lap the Kalshi reels again (a short tag list just ends).
      if (shownReels.length >= 3 && i >= items.length - 3) setLaps((n) => n + 1);
    },
    [items.length, shownReels.length],
  );

  return (
    <div className="relative mx-auto flex h-[calc(100dvh-var(--top-h)-var(--tab-h))] w-full max-w-[1200px] gap-6 md:px-6">
      <div className="relative h-full min-w-0 flex-1">
        <div className="pointer-events-none absolute inset-x-0 top-2.5 z-30 flex flex-col items-center gap-2 px-3">
          <Segmented
            options={FEED_FILTERS}
            value={filter}
            onChange={(f) => {
              setActiveIndex(0);
              choose(f);
            }}
            size="sm"
            ariaLabel="Feed"
            className="pointer-events-auto max-w-full overflow-x-auto [scrollbar-width:none]"
          />
          {tagOn && <TagChip tag={tag} />}
          <AnimatePresence>
            {fresh > 0 && (
              <motion.button
                type="button"
                initial={{ opacity: 0, y: -8, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6 }}
                onClick={() => {
                  play("whoosh");
                  setActiveIndex(0);
                  void reload();
                }}
                className="type-display pointer-events-auto inline-flex h-7 items-center gap-1.5 rounded-full bg-ride px-3 text-[10px] tracking-[0.06em] text-ink shadow-[0_8px_24px_-8px_rgb(184_255_44/0.8)]"
              >
                {fresh} NEW
              </motion.button>
            )}
          </AnimatePresence>
        </div>

        {items.length === 0 ? (
          <Empty />
        ) : (
          <div className={cn("h-full", tagOn && "pt-9")}>
            <div className="relative h-full">
              <ReelStack
                key={filter}
                items={items}
                getKey={(it: FeedItem) => it.key}
                bare={(it: FeedItem) => it.kind === "video" || it.kind === "live"}
                onActiveChange={onActive}
                render={(it: FeedItem, { active, index }: { active: boolean; index: number }) => {
                  const near = Math.abs(index - activeIndex) <= 1;
                  switch (it.kind) {
                    case "battle":
                      return <Reel battle={it.battle} active={active} near={near} wide={wide} accept={accept} />;
                    case "kalshi":
                      return <KalshiReel reel={it.reel} active={active} near={near} wide={wide} />;
                    case "video":
                      return <VideoReel video={it.video} active={active} near={near} wide={wide} />;
                    case "live":
                      return <LiveNewsReel stream={it.stream} active={active} near={near} wide={wide} />;
                  }
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* desktop: the lobby beside the reels, one chat for everyone on the app (2026-12-03);
          a battle's own chat is on its page and floats over its reel */}
      {wide && (
        <aside className="w-[360px] shrink-0 py-4">
          <ChatPanel slug={null} variant="panel" />
        </aside>
      )}
    </div>
  );
}

function Empty() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-10 px-6">
      <div className="relative" aria-hidden>
        {[3, 2, 1].map((i) => (
          <span
            key={i}
            className="type-display absolute inset-0 text-[64px] leading-none text-transparent"
            style={{ WebkitTextStroke: `1.25px ${echoColor(i / 3, 0.85 - i * 0.2)}`, transform: `translate(${i * 8}px, ${i * 6}px)` }}
          >
            FADE
          </span>
        ))}
        <span className="type-display relative block text-[64px] leading-none text-fg">FADE</span>
      </div>
      <CreateButton size="lg" label="START ONE" />
    </div>
  );
}
