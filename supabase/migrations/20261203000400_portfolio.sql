-- Portfolio (portfolio agent, docs/CONTRACT.md "Reels + Portfolio"):
--   user_watchlist      tickers a Privy user watches (Pyth crypto + US equities)
--   brokerage_links     one SnapTrade user per Privy user; the SnapTrade user secret is
--                       AES-256-GCM encrypted by the server (BROKERAGE_ENC_KEY) and never returned
--   portfolio_snapshots net-worth points written by the server at most once per 5 minutes per user
-- All three are private: RLS on with no anon/authenticated policies, so only the service role
-- (API routes that verify the Privy identity token) can read or write them.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.user_watchlist (
  privy_user_id text not null check (privy_user_id ~ '^did:privy:[A-Za-z0-9_-]{1,128}$'),
  ticker        text not null check (ticker ~ '^[A-Z][A-Z0-9.]{0,9}$'),
  added_at      timestamptz not null default now(),
  primary key (privy_user_id, ticker)
);

create table public.brokerage_links (
  privy_user_id     text primary key check (privy_user_id ~ '^did:privy:[A-Za-z0-9_-]{1,128}$'),
  snaptrade_user_id text not null unique,
  secret_enc        text not null check (secret_enc like 'v1:%'),
  created_at        timestamptz not null default now()
);

create table public.portfolio_snapshots (
  privy_user_id text not null check (privy_user_id ~ '^did:privy:[A-Za-z0-9_-]{1,128}$'),
  ts            timestamptz not null default now(),
  total_usd     numeric(20, 2) not null check (total_usd >= 0),
  -- USD per source at that moment, e.g. {"wallet": 812.40, "brokerage": 0}
  parts         jsonb not null default '{}'::jsonb,
  primary key (privy_user_id, ts)
);

-- ---------------------------------------------------------------------------
-- Functions (service role only)
-- ---------------------------------------------------------------------------

-- Writes a snapshot unless this user already has one in the last p_min_gap_secs.
-- Serialized per user, so concurrent portfolio fetches can't both write. true = written.
create function public.write_portfolio_snapshot(
  p_user text,
  p_total numeric,
  p_parts jsonb default '{}'::jsonb,
  p_min_gap_secs integer default 300
)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('portfolio_snapshot:' || p_user, 0));
  if exists (
    select 1 from public.portfolio_snapshots
    where privy_user_id = p_user
      and ts > now() - make_interval(secs => greatest(p_min_gap_secs, 60))
  ) then
    return false;
  end if;
  insert into public.portfolio_snapshots (privy_user_id, ts, total_usd, parts)
  values (p_user, now(), round(greatest(p_total, 0), 2), coalesce(p_parts, '{}'::jsonb));
  return true;
end;
$$;

-- Snapshots in [p_from, p_to], downsampled to <= p_max points (last snapshot per time bucket).
create function public.portfolio_history(
  p_user text,
  p_from timestamptz,
  p_to timestamptz default now(),
  p_max integer default 400
)
returns table (ts timestamptz, total_usd numeric)
language sql
stable
set search_path = ''
as $$
  with span as (
    select
      extract(epoch from p_from) as t0,
      greatest(extract(epoch from p_to) - extract(epoch from p_from), 1) as len,
      least(greatest(p_max, 1), 2000) as n
  ),
  bucketed as (
    select
      s.ts,
      s.total_usd,
      least(floor((extract(epoch from s.ts) - sp.t0) / sp.len * sp.n), sp.n - 1) as b
    from public.portfolio_snapshots s
    cross join span sp
    where s.privy_user_id = p_user and s.ts >= p_from and s.ts <= p_to
  )
  select distinct on (b) bucketed.ts, bucketed.total_usd
  from bucketed
  order by b, bucketed.ts desc;
$$;

-- ---------------------------------------------------------------------------
-- RLS + grants: no anon/authenticated access at all; only service_role
-- ---------------------------------------------------------------------------

alter table public.user_watchlist      enable row level security;
alter table public.brokerage_links     enable row level security;
alter table public.portfolio_snapshots enable row level security;
-- No policies on purpose: the service role bypasses RLS, everyone else sees nothing.

revoke all on public.user_watchlist, public.brokerage_links, public.portfolio_snapshots
  from public, anon, authenticated;
grant all on public.user_watchlist, public.brokerage_links, public.portfolio_snapshots to service_role;

revoke all on function public.write_portfolio_snapshot(text, numeric, jsonb, integer) from public, anon, authenticated;
grant execute on function public.write_portfolio_snapshot(text, numeric, jsonb, integer) to service_role;
revoke all on function public.portfolio_history(text, timestamptz, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.portfolio_history(text, timestamptz, timestamptz, integer) to service_role;
