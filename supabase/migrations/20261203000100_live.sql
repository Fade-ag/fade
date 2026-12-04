-- FADE live layer (docs/CONTRACT.md "Live layer"): chat, battle reads, price ticks, bettor rankings.
-- Depends on 20261203000000_init.sql (battles, bets, positions, kols, kol_stats).
-- Anon (and signed-in) clients only read; every write goes through the service role (API routes).
-- The every-minute POST to /api/live/ticks is scheduled in 20261203000200_cron.sql.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- Battle chat (battle_slug set) and lobby chat (battle_slug null). Authors are Privy-verified
-- Solana wallets; author_handle is the linked X handle (lowercase, no @) when there is one.
create table public.chat_messages (
  id            bigint generated always as identity primary key,
  battle_slug   text references public.battles (slug) on delete cascade,
  author_wallet text not null check (author_wallet ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  author_handle text check (author_handle ~ '^[a-z0-9_]{1,15}$'),
  body          text not null check (char_length(body) between 1 and 140),
  created_at    timestamptz not null default now()
);

-- Latest read per battle (signals + verdict + tags). ai = Claude wrote verdict/tags; false = rules only.
-- final = written after the battle settled or voided (never recomputed).
create table public.battle_reads (
  battle_slug text primary key references public.battles (slug) on delete cascade,
  signals     jsonb not null default '{}'::jsonb,
  verdict     text not null check (char_length(verdict) between 1 and 48),
  tags        text[] not null default '{}' check (cardinality(tags) <= 3),
  lean        text check (lean in ('ride', 'fade')),
  ai          boolean not null default false,
  model       text,
  final       boolean not null default false,
  created_at  timestamptz not null default now()
);

-- One Pyth price per asset per publish second (cron: one row per asset per minute).
create table public.price_ticks (
  asset text not null check (asset in ('BTC', 'ETH', 'SOL', 'HYPE', 'DOGE')),
  ts    timestamptz not null,
  price numeric not null check (price > 0),
  primary key (asset, ts)
);

-- Spend guard for Claude reads: one row per Claude call, claimed atomically BEFORE the call
-- (claim_ai_read). battle_reads keeps only the latest read per battle, so it cannot count calls.
-- Service role only; never exposed.
create table public.ai_read_calls (
  id          bigint generated always as identity primary key,
  battle_slug text not null references public.battles (slug) on delete cascade,
  final       boolean not null default false,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

create index chat_messages_battle_id_idx     on public.chat_messages (battle_slug, id desc);       -- battle chat page
create index chat_messages_lobby_id_idx      on public.chat_messages (id desc) where battle_slug is null; -- lobby page
create index chat_messages_author_created_idx on public.chat_messages (author_wallet, created_at desc); -- rate limit + handles

create index ai_read_calls_created_at_idx      on public.ai_read_calls (created_at);                 -- daily cap
create index ai_read_calls_slug_created_at_idx on public.ai_read_calls (battle_slug, created_at desc); -- per-battle gap

-- ---------------------------------------------------------------------------
-- Bettor rankings
-- ---------------------------------------------------------------------------

-- One row per wallet that has staked.
--   bets   = battles bet on
--   wins   = settled battles where the wallet's bigger side won (one-sided: it was on the winning side)
--   pnl    = sum over settled battles of payout - stake, payout = winning stake * (pot - rake) / winning pool,
--            rake = 5% of the pot capped at the losing pool (void battles refund: 0)
--   volume = total staked (all battles, open included)
--   streak = consecutive wins counting back from the most recently settled battle
--   handle = verified KOL handle for the wallet, else the X handle it last chatted with
create view public.bettor_stats with (security_invoker = true) as
with stakes as (
  select
    p.wallet,
    p.battle_slug,
    p.ride_amount,
    p.fade_amount,
    p.ride_amount + p.fade_amount as staked,
    b.status,
    b.outcome,
    coalesce(b.settled_at, b.expiry_at) as settled_at,
    b.ride_pool,
    b.fade_pool
  from public.positions p
  join public.battles b on b.slug = p.battle_slug
  where p.ride_amount + p.fade_amount > 0
),
results as (
  select
    s.wallet,
    s.battle_slug,
    s.settled_at,
    s.won_stake > s.staked - s.won_stake as won,
    case
      when s.win_pool > 0 then
        s.won_stake * (s.win_pool + s.lose_pool - least((s.win_pool + s.lose_pool) * 0.05, s.lose_pool)) / s.win_pool
      else 0
    end - s.staked as pnl
  from (
    select
      x.*,
      case when x.outcome = 'ride' then x.ride_amount else x.fade_amount end as won_stake,
      case when x.outcome = 'ride' then x.ride_pool else x.fade_pool end as win_pool,
      case when x.outcome = 'ride' then x.fade_pool else x.ride_pool end as lose_pool
    from stakes x
    where x.status = 'settled' and x.outcome in ('ride', 'fade')
  ) s
),
ranked as (
  select
    r.wallet,
    r.won,
    row_number() over (partition by r.wallet order by r.settled_at desc, r.battle_slug desc) as rn
  from results r
),
streaks as (
  select wallet, coalesce(min(rn) filter (where not won) - 1, count(*)) as streak
  from ranked
  group by wallet
),
tally as (
  select wallet, count(*) filter (where won) as wins, round(sum(pnl), 6) as pnl
  from results
  group by wallet
),
totals as (
  select wallet, count(*) as bets, sum(staked) as volume
  from stakes
  group by wallet
)
select
  t.wallet,
  coalesce(kh.handle, ch.handle) as handle,
  t.bets::integer as bets,
  coalesce(r.wins, 0)::integer as wins,
  coalesce(r.pnl, 0)::numeric(20, 6) as pnl,
  t.volume::numeric(20, 6) as volume,
  coalesce(s.streak, 0)::integer as streak
from totals t
left join tally r on r.wallet = t.wallet
left join streaks s on s.wallet = t.wallet
left join lateral (
  select k.handle from public.kols k where k.wallet = t.wallet order by k.verified_at desc nulls last limit 1
) kh on true
left join lateral (
  select c.author_handle as handle
  from public.chat_messages c
  where c.author_wallet = t.wallet and c.author_handle is not null
  order by c.created_at desc
  limit 1
) ch on true;

-- ---------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------

-- Atomic chat post with a per-author gap (default 1 message / 3s).
-- Returns {ok: true, message: row} or {ok: false, retry_after: seconds}.
create function public.post_chat_message(
  p_slug text,
  p_wallet text,
  p_handle text,
  p_body text,
  p_gap_seconds integer default 3
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last timestamptz;
  v_row public.chat_messages;
begin
  perform pg_advisory_xact_lock(hashtext('fade:chat:' || p_wallet));
  select max(created_at) into v_last
  from public.chat_messages
  where author_wallet = p_wallet
    and created_at > now() - make_interval(secs => p_gap_seconds);
  if v_last is not null then
    return jsonb_build_object(
      'ok', false,
      'retry_after', greatest(1, ceil(extract(epoch from (v_last + make_interval(secs => p_gap_seconds) - now()))))
    );
  end if;
  insert into public.chat_messages (battle_slug, author_wallet, author_handle, body)
  values (p_slug, p_wallet, p_handle, p_body)
  returning * into v_row;
  return jsonb_build_object('ok', true, 'message', to_jsonb(v_row));
end;
$$;

-- Claims one Claude call for a battle read. True = go ahead (the call is already counted).
-- False = another call for this battle ran inside p_min_gap_seconds (open) or the final read was
-- already claimed (final), or p_daily_cap calls were claimed since 00:00 UTC.
create function public.claim_ai_read(
  p_slug text,
  p_final boolean,
  p_daily_cap integer,
  p_min_gap_seconds integer default 600
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- One global lock: the cap check and the insert are atomic across concurrent requests.
  perform pg_advisory_xact_lock(hashtext('fade:ai_read'));
  if p_final then
    if exists (select 1 from public.ai_read_calls where battle_slug = p_slug and final) then
      return false;
    end if;
  elsif exists (
    select 1 from public.ai_read_calls
    where battle_slug = p_slug
      and created_at > now() - make_interval(secs => p_min_gap_seconds)
  ) then
    return false;
  end if;
  if (
    select count(*) from public.ai_read_calls
    where created_at >= (date_trunc('day', now() at time zone 'utc') at time zone 'utc')
  ) >= greatest(p_daily_cap, 0) then
    return false;
  end if;
  insert into public.ai_read_calls (battle_slug, final) values (p_slug, p_final);
  return true;
end;
$$;

-- Price history for charts: the last tick in each of up to p_max equal time buckets in [p_from, p_to].
create function public.price_history(
  p_asset text,
  p_from timestamptz,
  p_to timestamptz default now(),
  p_max integer default 500
)
returns table (ts timestamptz, price numeric)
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
      t.ts,
      t.price,
      least(floor((extract(epoch from t.ts) - s.t0) / s.len * s.n), s.n - 1) as b
    from public.price_ticks t
    cross join span s
    where t.asset = p_asset and t.ts >= p_from and t.ts <= p_to
  )
  select distinct on (b) bucketed.ts, bucketed.price
  from bucketed
  order by b, bucketed.ts desc;
$$;

-- ---------------------------------------------------------------------------
-- RLS + grants: anon/authenticated read; only service_role writes
-- ---------------------------------------------------------------------------

alter table public.chat_messages enable row level security;
alter table public.battle_reads  enable row level security;
alter table public.price_ticks   enable row level security;
alter table public.ai_read_calls enable row level security;

create policy "chat is public"         on public.chat_messages for select to anon, authenticated using (true);
create policy "reads are public"       on public.battle_reads  for select to anon, authenticated using (true);
create policy "price ticks are public" on public.price_ticks   for select to anon, authenticated using (true);
-- ai_read_calls: no policies, so only the service role (bypasses RLS) can touch it.

revoke all on public.chat_messages, public.battle_reads, public.price_ticks, public.ai_read_calls
  from anon, authenticated;
revoke all on sequence public.chat_messages_id_seq, public.ai_read_calls_id_seq from anon, authenticated;
grant select on public.chat_messages, public.battle_reads, public.price_ticks to anon, authenticated;
grant select on public.bettor_stats to anon, authenticated;
grant all on public.chat_messages, public.battle_reads, public.price_ticks, public.ai_read_calls to service_role;
grant usage, select on sequence public.chat_messages_id_seq, public.ai_read_calls_id_seq to service_role;
grant select on public.bettor_stats to service_role;

revoke all on function public.post_chat_message(text, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.post_chat_message(text, text, text, text, integer) to service_role;
revoke all on function public.claim_ai_read(text, boolean, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_ai_read(text, boolean, integer, integer) to service_role;
revoke all on function public.price_history(text, timestamptz, timestamptz, integer) from public;
grant execute on function public.price_history(text, timestamptz, timestamptz, integer) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Realtime: chat_messages
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_messages'
  ) then
    alter publication supabase_realtime add table public.chat_messages;
  end if;
end;
$$;
