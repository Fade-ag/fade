-- House wallets: the 1H BLITZ seeder (scripts/rolling-markets.ts) bets both sides of every
-- rolling pot. Those are real on-chain bets but not players: the app keeps them off the live
-- tape and bet alerts (lib/live/house.ts), and the leaderboard view below skips them.
-- The script registers its wallet here on start.

create table if not exists public.house_wallets (
  wallet text primary key,
  label text not null default 'house',
  created_at timestamptz not null default now()
);

alter table public.house_wallets enable row level security;
drop policy if exists "house wallets are public" on public.house_wallets;
create policy "house wallets are public" on public.house_wallets for select to anon, authenticated using (true);
grant select on public.house_wallets to anon, authenticated;
grant all on public.house_wallets to service_role;

-- Same view as 20261203000100_live.sql, minus house wallets.
create or replace view public.bettor_stats with (security_invoker = true) as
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
    and not exists (select 1 from public.house_wallets h where h.wallet = p.wallet)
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
