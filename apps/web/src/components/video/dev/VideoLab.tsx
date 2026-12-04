"use client";

import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { FxLayer, ReelStack } from "@/components/app/kit";
import { TabBar } from "@/components/app/Nav";
import { Toaster } from "@/components/app/Toaster";
import { TopBar } from "@/components/app/TopBar";
import { KolLine } from "@/components/battle/parts";
import { CreateProvider } from "@/components/create/CreateContext";
import { ChatPanel } from "@/components/live/ChatPanel";
import { KalshiSheetHost } from "@/components/reels/KalshiSheet";
import { EchoButton } from "@/components/ui/EchoButton";
import { WalletProvider } from "@/components/wallet/WalletProvider";
import { cn } from "@/lib/cn";
import { useMedia, WIDE } from "@/lib/hooks/useMedia";
import { useVideoFeed, weaveVideos } from "@/lib/video/useVideoFeed";
import type { VideoReelRow, VideosResponse } from "@/lib/video/types";
import { TickerDock } from "../Dock";
import { LiveNewsReel } from "../LiveNewsReel";
import { PostInline } from "../TweetEmbed";
import { TweetSheet } from "../TweetSheet";
import { VideoReel } from "../VideoReel";

/**
 * Dev-only video news lab (/dev/video). Real data only: GET /api/videos (the live
 * video_reels table + LIVE NEWS descriptor), Kalshi odds, Pyth prices, a real long-standing
 * post by @solana. One player at a time, like the feed.
 *   /dev/video                    every surface in a 390x844 frame, with an ACTIVE toggle
 *   /dev/video?frame=feed&at=N    the app shell + ReelStack (LIVE NEWS, then the clips), from reel N
 *   /dev/video?frame=post         the X post demo inside the app shell (phone widths)
 *   ?active=live|clip-1|…         which frame starts active (overview)
 */

const POST = { id: "1805587979723063440", url: "https://x.com/solana/status/1805587979723063440" };
/** KolLine needs a row; only the handle and the post are real here (no call, no battle). */
const POST_ROW = {
  kol_handle: "solana",
  kol_name: "Solana",
  kol_avatar_url: null,
  kol_verified: false,
  creator: "",
  tweet_url: POST.url,
};

const noop = () => () => {};
function useQuery(): URLSearchParams {
  const search = useSyncExternalStore(noop, () => window.location.search, () => "");
  return useMemo(() => new URLSearchParams(search), [search]);
}

export function VideoLab() {
  return (
    <WalletProvider>
      <CreateProvider>
        <Lab />
        <KalshiSheetHost />
        <Toaster />
        <FxLayer />
      </CreateProvider>
    </WalletProvider>
  );
}

function Lab() {
  const q = useQuery();
  const feed = useVideoFeed();
  if (q.get("frame") === "feed") return <FeedShell feed={feed} at={Number(q.get("at") ?? 0) || 0} />;
  if (q.get("frame") === "post")
    return (
      <AppShell>
        <div className="mx-auto h-[calc(100dvh-var(--top-h)-var(--tab-h))] w-full max-w-[560px]">
          <PostDemo />
        </div>
      </AppShell>
    );
  return <Overview feed={feed} start={q.get("active") ?? "live"} />;
}

/** Up to three clips: a Kalshi pair, a ticker pair when there is one, then the next best. */
function pickClips(videos: VideoReelRow[]): VideoReelRow[] {
  const out: VideoReelRow[] = [];
  const add = (v: VideoReelRow | undefined) => v && !out.includes(v) && out.push(v);
  add(videos.find((v) => v.pair_kind === "kalshi"));
  add(videos.find((v) => v.pair_kind === "ticker"));
  for (const v of videos) if (out.length < 3) add(v);
  return out;
}

function Overview({ feed, start }: { feed: VideosResponse | null; start: string }) {
  const [active, setActive] = useState<string | null>(start === "none" ? null : start);
  const clips = useMemo(() => pickClips(feed?.videos ?? []), [feed]);
  const toggle = (id: string) => setActive((a) => (a === id ? null : id));

  return (
    <main className="min-h-dvh px-4 py-6 md:px-8">
      <h1 className="type-display text-[26px] text-fg">VIDEO NEWS LAB</h1>
      <p className="mt-1 max-w-[70ch] text-[13px] text-mute">
        Dev only. GET /api/videos ({feed ? `${feed.videos.length} clips, ${feed.live.sources.length} live sources` : "loading"}), live Kalshi odds and Pyth prices.
        One frame is active at a time, like the feed.
      </p>
      <div className="mt-6 flex flex-wrap gap-x-6 gap-y-8">
        <Frame id="post" label="X POST" active={active === "post"} onToggle={toggle}>
          <PostDemo />
        </Frame>
        <Frame id="live" label="LIVE NEWS" active={active === "live"} onToggle={toggle}>
          {feed && <LiveNewsReel stream={feed.live} active={active === "live"} near wide={false} />}
        </Frame>
        {clips.map((v, k) => {
          const id = `clip-${k + 1}`;
          return (
            <Frame key={v.video_id} id={id} label={`CLIP ${k + 1} · ${v.pair_kind === "kalshi" ? "KALSHI" : "TICKER"}`} active={active === id} onToggle={toggle}>
              <VideoReel video={v} active={active === id} near wide={false} />
            </Frame>
          );
        })}
        <Frame id="docks" label="TICKER DOCKS">
          {feed && <DockDemo battles={feed.live.battles ?? {}} />}
        </Frame>
      </div>
    </main>
  );
}

/** A 390x844 phone: the app's top bar (81px) and tab bar (60px) bands around a 703px reel. */
function Frame({ id, label, active, onToggle, children }: { id: string; label: string; active?: boolean; onToggle?: (id: string) => void; children: ReactNode }) {
  return (
    <section className="flex w-[390px] flex-col gap-2" data-frame={id}>
      <div className="flex h-7 items-center justify-between">
        <span className="type-label">{label}</span>
        {onToggle && (
          <button
            type="button"
            onClick={() => onToggle(id)}
            aria-pressed={!!active}
            className={cn(
              "type-display inline-flex h-7 items-center rounded-full px-3 text-[9.5px] tracking-[0.08em] transition-colors",
              active ? "bg-ride text-ink" : "border border-line-2 text-chrome hover:text-fg",
            )}
          >
            {active ? "ACTIVE" : "MAKE ACTIVE"}
          </button>
        )}
      </div>
      <div data-phone={id} className="relative flex h-[844px] w-[390px] flex-col overflow-hidden rounded-[30px] border border-line-2 bg-ink">
        <div aria-hidden className="h-[81px] shrink-0 border-b border-line bg-ink-1/70" />
        <div className="relative h-[703px] shrink-0 bg-[#030405]">{children}</div>
        <div aria-hidden className="h-[60px] shrink-0 border-t border-line bg-ink-1/70" />
      </div>
    </section>
  );
}

function PostDemo() {
  const [open, setOpen] = useState(false);
  return (
    <div className="h-full overflow-y-auto px-4 pt-5 pb-6">
      <p className="type-label">REEL ROW: TAP THE X GLYPH</p>
      <KolLine battle={POST_ROW} size={40} link={false} className="mt-3" />
      <p className="type-label mt-8">BATTLE PAGE: INLINE UNDER THE CALL</p>
      <KolLine battle={POST_ROW} size={44} link={false} className="mt-3" />
      <PostInline id={POST.id} url={POST.url} />
      <EchoButton tone="ghost" size="sm" className="mt-6" onClick={() => setOpen(true)}>
        OPEN THE SHEET
      </EchoButton>
      <TweetSheet open={open} onClose={() => setOpen(false)} id={POST.id} url={POST.url} />
    </div>
  );
}

/** The three ticker paths: live battle, new battle (openWith preset), watchlist. */
function DockDemo({ battles }: { battles: Record<string, string> }) {
  const noBattle = (["ETH", "SOL", "HYPE", "DOGE", "BTC"] as const).find((a) => !battles[a]) ?? null;
  const withBattle = (["BTC", "SOL", "DOGE", "HYPE", "ETH"] as const).find((a) => battles[a]) ?? null;
  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto px-3 pt-4 pb-4">
      {withBattle && <TickerDock symbol={`Crypto.${withBattle}/USD`} battleSlug={battles[withBattle] ?? null} active near className="glass rounded-[18px] p-3" />}
      {noBattle && <TickerDock symbol={`Crypto.${noBattle}/USD`} battleSlug={null} active near className="glass rounded-[18px] p-3" />}
      <TickerDock symbol="Equity.US.TSLA/USD" battleSlug={null} active near className="glass rounded-[18px] p-3" />
    </div>
  );
}

/** The (app) layout's shell: TopBar, the --top-h / --tab-h sizes, TabBar. */
function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="[--tab-h:calc(60px+env(safe-area-inset-bottom))] [--top-h:calc(81px+env(safe-area-inset-top))] has-[[data-ticker]:empty]:[--top-h:calc(53px+env(safe-area-inset-top))] md:[--tab-h:0px]">
      <div className="flex min-h-dvh flex-col">
        <TopBar />
        <main className="flex flex-1 flex-col pb-[var(--tab-h)]">{children}</main>
      </div>
      <TabBar />
    </div>
  );
}

/** ReelFeed's frame (reel column, lobby chat beside it on desktop) around LIVE NEWS + clips: how the lead's mount behaves. */
function FeedShell({ feed, at }: { feed: VideosResponse | null; at: number }) {
  const items = useMemo(() => (feed ? weaveVideos([], feed) : []), [feed]);
  const wide = useMedia(WIDE);
  const [activeIndex, setActiveIndex] = useState(at);
  return (
    <AppShell>
      <div className="relative mx-auto flex h-[calc(100dvh-var(--top-h)-var(--tab-h))] w-full max-w-[1200px] gap-6 md:px-6">
        <div className="relative h-full min-w-0 flex-1">
          {items.length > 0 && (
            <ReelStack
              items={items}
              initialIndex={at}
              getKey={(it) => it.key}
              onActiveChange={(i) => setActiveIndex(i)}
              render={(it, { active, index }) => {
                const near = Math.abs(index - activeIndex) <= 1;
                if (it.kind === "live") return <LiveNewsReel stream={it.stream} active={active} near={near} wide={wide} />;
                if (it.kind === "video") return <VideoReel video={it.video} active={active} near={near} wide={wide} />;
                return null;
              }}
            />
          )}
        </div>
        {wide && (
          <aside className="w-[360px] shrink-0 py-4">
            <ChatPanel slug={null} variant="panel" />
          </aside>
        )}
      </div>
    </AppShell>
  );
}
