-- FADE schema (docs/CONTRACT.md). Amounts are USDC in human units, prices are USD.
-- The chain is the source of truth: API routes upsert these rows with the service role.
-- Anon (and signed-in) clients only read; RLS blocks every write that is not service role.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.battles (
  slug            text primary key check (slug ~ '^[A-Za-z0-9]{4,16}$'),
  address         text not null unique,
  creator         text not null,
  kol_handle      text check (kol_handle ~ '^[a-z0-9_]{1,15}$'),  -- lowercase, no @
  kol_name        text,
  kol_avatar_url  text,
  kol_verified    boolean not null default false,                  -- true = sourced from a real X post
  tweet_id        text,
  tweet_url       text,
  call_text       text,
  asset           text not null check (asset in ('BTC', 'ETH', 'SOL', 'HYPE', 'DOGE')),
  feed_id         text not null,                                   -- Pyth feed id, lowercase hex, no 0x
  direction       text not null check (direction in ('above', 'below')),
  target_price    numeric not null,
  created_at      timestamptz not null default now(),
  close_at        timestamptz not null,
  expiry_at       timestamptz not null,
  ride_pool       numeric(20, 6) not null default 0,
  fade_pool       numeric(20, 6) not null default 0,
  -- Total pot, kept by Postgres so feeds can `order('pot')` through PostgREST.
  pot             numeric(20, 6) generated always as (ride_pool + fade_pool) stored,
  ride_count      integer not null default 0,
  fade_count      integer not null default 0,
  status          text not null default 'open' check (status in ('open', 'settled', 'void')),
  outcome         text check (outcome in ('ride', 'fade')),
  settle_price    numeric,
  settled_at      timestamptz,
  protocol_fee    numeric(20, 6) not null default 0,
  kol_fee         numeric(20, 6) not null default 0,
  kol_fee_claimed boolean not null default false,
  kol_wallet      text,
  updated_at      timestamptz not null default now()
);

create table public.bets (
  signature   text not null,
  battle_slug text not null references public.battles (slug) on delete cascade,
  wallet      text not null,
  side        text not null check (side in ('ride', 'fade')),
  amount      numeric(20, 6) not null check (amount > 0),
  created_at  timestamptz not null default now(),
  primary key (signature, battle_slug, wallet)
);

create table public.positions (
  battle_slug text not null references public.battles (slug) on delete cascade,
  wallet      text not null,
  ride_amount numeric(20, 6) not null default 0,
  fade_amount numeric(20, 6) not null default 0,
  claimed     boolean not null default false,
  primary key (battle_slug, wallet)
);

create table public.kols (
  handle      text primary key check (handle ~ '^[a-z0-9_]{1,15}$'),
  name        text,
  avatar_url  text,
  wallet      text,
  verified_at timestamptz
);

-- Server-only: one devnet faucet claim per wallet per window (see try_faucet_claim).
create table public.faucet_claims (
  id         bigint generated always as identity primary key,
  wallet     text not null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Indexes (feeds, keeper sweep, KOL pages, activity, faucet window)
-- ---------------------------------------------------------------------------

create index battles_status_close_at_idx  on public.battles (status, close_at);         -- closing soon
create index battles_status_expiry_at_idx on public.battles (status, expiry_at);        -- ending soon + keeper sweep
create index battles_status_pot_idx       on public.battles (status, pot desc);         -- biggest pots
create index battles_created_at_idx       on public.battles (created_at desc);          -- newest
create index battles_kol_created_at_idx   on public.battles (kol_handle, created_at desc);
create index battles_creator_idx          on public.battles (creator);

create index bets_battle_created_at_idx on public.bets (battle_slug, created_at desc);   -- battle tape + HOT volume
create index bets_created_at_idx        on public.bets (created_at desc);               -- global tape
create index bets_wallet_created_at_idx on public.bets (wallet, created_at desc);       -- my bets

create index positions_wallet_idx on public.positions (wallet);

create index faucet_claims_wallet_created_at_idx on public.faucet_claims (wallet, created_at desc);

-- ---------------------------------------------------------------------------
-- updated_at
-- ---------------------------------------------------------------------------

create function public.touch_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger battles_touch_updated_at
  before update on public.battles
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Views (security_invoker: the caller's RLS applies)
-- ---------------------------------------------------------------------------

-- Per-KOL record. wins = settled battles where RIDE won (the call was right).
-- win_rate is a fraction 0..1 (null until a battle settles).
create view public.kol_stats with (security_invoker = true) as
select
  b.kol_handle as handle,
  coalesce(
    max(k.name),
    (array_agg(b.kol_name order by b.created_at desc) filter (where b.kol_name is not null))[1]
  ) as name,
  coalesce(
    max(k.avatar_url),
    (array_agg(b.kol_avatar_url order by b.created_at desc) filter (where b.kol_avatar_url is not null))[1]
  ) as avatar_url,
  count(*)::integer as battles,
  (count(*) filter (where b.status = 'settled'))::integer as settled,
  (count(*) filter (where b.status = 'settled' and b.outcome = 'ride'))::integer as wins,
  round(
    (count(*) filter (where b.status = 'settled' and b.outcome = 'ride'))::numeric
      / nullif(count(*) filter (where b.status = 'settled'), 0),
    4
  ) as win_rate,
  coalesce(sum(b.pot), 0)::numeric(20, 6) as volume,
  coalesce(sum(b.kol_fee) filter (where b.status = 'settled' and not b.kol_fee_claimed), 0)::numeric(20, 6)
    as unclaimed_fees
from public.battles b
left join public.kols k on k.handle = b.kol_handle
where b.kol_handle is not null
group by b.kol_handle;

-- Landing / header numbers. live = open and not yet expired.
create view public.global_stats with (security_invoker = true) as
select
  coalesce(sum(pot), 0)::numeric(20, 6) as total_volume,
  (count(*) filter (where status = 'open' and expiry_at > now()))::integer as live_count,
  count(*)::integer as battles_count
from public.battles;

-- HOT feed source: open battles + bet volume in the last hour.
-- Query: from('battles_hot').select('*').order('volume_1h', {ascending: false}).order('pot', {ascending: false})
create view public.battles_hot with (security_invoker = true) as
select
  b.*,
  coalesce(v.volume_1h, 0)::numeric(20, 6) as volume_1h
from public.battles b
left join lateral (
  select sum(x.amount) as volume_1h
  from public.bets x
  where x.battle_slug = b.slug
    and x.created_at > now() - interval '1 hour'
) v on true
where b.status = 'open';

-- ---------------------------------------------------------------------------
-- Faucet window (atomic check + insert; service role only)
-- ---------------------------------------------------------------------------

-- Returns the new claim id, or null when the wallet claimed inside the window.
create function public.try_faucet_claim(p_wallet text, p_window_seconds integer default 600)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform pg_advisory_xact_lock(hashtext('fade:faucet:' || p_wallet));
  if exists (
    select 1 from public.faucet_claims
    where wallet = p_wallet
      and created_at > now() - make_interval(secs => p_window_seconds)
  ) then
    return null;
  end if;
  insert into public.faucet_claims (wallet) values (p_wallet) returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS + grants: anon/authenticated read; only service_role writes
-- ---------------------------------------------------------------------------

alter table public.battles       enable row level security;
alter table public.bets          enable row level security;
alter table public.positions     enable row level security;
alter table public.kols          enable row level security;
alter table public.faucet_claims enable row level security;

create policy "battles are public" on public.battles   for select to anon, authenticated using (true);
create policy "bets are public"    on public.bets      for select to anon, authenticated using (true);
create policy "positions are public" on public.positions for select to anon, authenticated using (true);
create policy "kols are public"    on public.kols      for select to anon, authenticated using (true);
-- faucet_claims: no policies, so only the service role (bypasses RLS) can touch it.

revoke all on public.battles, public.bets, public.positions, public.kols, public.faucet_claims
  from anon, authenticated;
grant select on public.battles, public.bets, public.positions, public.kols to anon, authenticated;
grant select on public.kol_stats, public.global_stats, public.battles_hot to anon, authenticated;
grant all on public.battles, public.bets, public.positions, public.kols, public.faucet_claims to service_role;
grant select on public.kol_stats, public.global_stats, public.battles_hot to service_role;

revoke all on function public.try_faucet_claim(text, integer) from public, anon, authenticated;
grant execute on function public.try_faucet_claim(text, integer) to service_role;
revoke all on function public.touch_updated_at() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Realtime: battles + bets
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'battles'
  ) then
    alter publication supabase_realtime add table public.battles;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'bets'
  ) then
    alter publication supabase_realtime add table public.bets;
  end if;
end;
$$;
