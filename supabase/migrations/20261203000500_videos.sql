-- Video news reels (news agent). docs/CONTRACT.md "Video news"; rules + tests in docs/qa/youtube-embeds.md.
-- Recent Shorts from an allowlist of official channels (lib/video/channels.ts), each paired with a
-- Kalshi market (pair_kind 'kalshi', pair_ref = market_reels.ticker) or a Pyth ticker (pair_kind
-- 'ticker', pair_ref = Pyth symbol). Played only through YouTube's official embed; thumb_url is
-- YouTube's own thumbnail, shown only as the poster of the same video.
-- Written only by the service role (/api/cron/sync-videos); public read.
--   active    = in the feed: embeddable (oEmbed 200), paired, published within 72h
--   score     = pairing weight (Kalshi 24h volume, log10; live battle on a ticker); views are never stored
--   checked_at = last oEmbed check
-- Cron: fade-sync-videos, every 15 min -> POST {site_url}/api/cron/sync-videos (x-cron-secret),
-- through private.cron_post from 20261203000200_cron.sql.

create table public.video_reels (
  video_id      text primary key check (video_id ~ '^[A-Za-z0-9_-]{11}$'),
  channel_id    text not null check (channel_id ~ '^UC[A-Za-z0-9_-]{22}$'),
  channel_title text not null,
  title         text not null,
  published_at  timestamptz not null,
  kind          text not null check (kind in ('short', 'clip')),
  thumb_url     text not null check (thumb_url ~ '^https://i[0-9]?\.ytimg\.com/'),
  tags          text[] not null default '{}',
  pair_kind     text not null check (pair_kind in ('kalshi', 'ticker')),
  pair_ref      text not null,
  score         real not null default 0,
  active        boolean not null default false,
  checked_at    timestamptz not null default now()
);

create index video_reels_feed_idx on public.video_reels (published_at desc) where active;

alter table public.video_reels enable row level security;
create policy "video reels are public" on public.video_reels for select to anon, authenticated using (true);

revoke all on public.video_reels from anon, authenticated;
grant select on public.video_reels to anon, authenticated;
grant all on public.video_reels to service_role;

-- cron.schedule upserts by job name, so re-running this is safe.
select cron.schedule('fade-sync-videos', '*/15 * * * *', $$select private.cron_post('/api/cron/sync-videos')$$);
