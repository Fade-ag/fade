-- Rolling Pyth markets (2026-12-03): the house keeps a 1-hour battle open on SOL, BTC and ETH
-- around the clock (scripts/rolling-markets.ts), with no KOL behind it.
--   battle_type = 'KOL'      a KOL call or a user-created battle (+ CREATE); every existing row
--   battle_type = 'ROLLING'  a house market: the UI shows a 1H BLITZ badge instead of an X handle, and the
--                            LIVE feed lists these after the KOL / user battles
-- The chain has no such field: the spawner writes it with the row, and the sync never overwrites it.

alter table public.battles
  add column battle_type text not null default 'KOL' check (battle_type in ('KOL', 'ROLLING'));

-- The spawner's "is one still taking bets?" check, and the feed's split.
create index battles_type_status_close_at_idx on public.battles (battle_type, status, close_at);

-- battles_hot selects b.*, and a view's column list is fixed when it is created: recreate it so it
-- carries battle_type (same definition and grants as 20261203000000_init.sql).
drop view public.battles_hot;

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

revoke all on public.battles_hot from anon, authenticated;
grant select on public.battles_hot to anon, authenticated, service_role;
