-- Kalshi market reels for the LIVE feed (reels agent). docs/CONTRACT.md "Reels + Portfolio".
-- Written only by the service role (/api/cron/sync-kalshi, scripts/seed-reels.ts); public read.
--   active = in the LIVE feed (rank 1..20); rank 21+ = bench kept fresh for the tag filter;
--   rank null = retired (pruned after 7 days).
-- Cron: fade-sync-kalshi, every 5 min -> POST {site_url}/api/cron/sync-kalshi (x-cron-secret),
-- through private.cron_post from 20261203000200_cron.sql.

create table public.market_reels (
  ticker        text primary key,
  event_ticker  text not null,
  series_ticker text not null,
  title         text not null,
  hook          text not null,
  yes_price     integer not null check (yes_price between 0 and 100),
  no_price      integer not null check (no_price between 0 and 100),
  volume        bigint not null default 0,
  volume_24h    bigint not null default 0,
  close_time    timestamptz,
  tags          text[] not null default '{}',
  video_url     text,
  embed_url     text,
  kalshi_url    text not null,
  active        boolean not null default false,
  rank          integer,
  -- Kalshi YES-price history for the reel background: [[unix_sec, cents], ...], oldest first.
  chart         jsonb,
  updated_at    timestamptz not null default now()
);

create index market_reels_feed_idx on public.market_reels (rank) where rank is not null;
create index market_reels_tags_idx on public.market_reels using gin (tags);

create trigger market_reels_touch_updated_at
  before update on public.market_reels
  for each row execute function public.touch_updated_at();

alter table public.market_reels enable row level security;
create policy "market reels are public" on public.market_reels for select to anon, authenticated using (true);

revoke all on public.market_reels from anon, authenticated;
grant select on public.market_reels to anon, authenticated;
grant all on public.market_reels to service_role;

-- cron.schedule upserts by job name, so re-running this is safe.
select cron.schedule('fade-sync-kalshi', '*/5 * * * *', $$select private.cron_post('/api/cron/sync-kalshi')$$);
