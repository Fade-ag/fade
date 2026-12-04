-- Portfolio snapshot retention (lead decision), run daily by pg_cron:
--   younger than 48 h     every row
--   48 h to 30 days       the last row per user per UTC hour
--   older than 30 days    the last row per user per UTC day, kept forever
-- portfolio_history now starts its buckets at the user's first snapshot in range, so a young
-- account or the ALL range gets the full point budget, one point per bucket across the
-- mixed resolutions.

-- ---------------------------------------------------------------------------
-- Retention
-- ---------------------------------------------------------------------------

-- Thins portfolio_snapshots to the tiers above and returns the number of rows deleted.
-- p_user limits it to one user (null = everyone). Safe to re-run: a thinned bucket keeps its row.
create or replace function private.prune_portfolio_snapshots(p_user text default null)
returns integer
language sql
set search_path = ''
as $$
  with ranked as (
    select
      s.privy_user_id,
      s.ts,
      row_number() over (
        partition by
          s.privy_user_id,
          case
            when s.ts < now() - interval '30 days'
              then 'd' || floor(extract(epoch from s.ts) / 86400)::bigint
            else 'h' || floor(extract(epoch from s.ts) / 3600)::bigint
          end
        order by s.ts desc
      ) as rn
    from public.portfolio_snapshots s
    where s.ts < now() - interval '48 hours'
      and (p_user is null or s.privy_user_id = p_user)
  ),
  gone as (
    delete from public.portfolio_snapshots s
    using ranked r
    where r.rn > 1
      and s.privy_user_id = r.privy_user_id
      and s.ts = r.ts
    returning 1
  )
  select count(*)::integer from gone;
$$;

revoke all on function private.prune_portfolio_snapshots(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- History: buckets from the first snapshot in range, not from p_from
-- ---------------------------------------------------------------------------

-- Snapshots in [p_from, p_to], downsampled to <= p_max points (last snapshot per time bucket).
-- Buckets span [first snapshot in range, p_to], so ALL (p_from far back) and young accounts
-- spend the whole budget on real data.
create or replace function public.portfolio_history(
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
  with pts as (
    select s.ts, s.total_usd
    from public.portfolio_snapshots s
    where s.privy_user_id = p_user and s.ts >= p_from and s.ts <= p_to
  ),
  span as (
    select
      extract(epoch from min(pts.ts)) as t0,
      greatest(extract(epoch from p_to) - extract(epoch from min(pts.ts)), 1) as len,
      least(greatest(p_max, 1), 2000) as n
    from pts
  ),
  bucketed as (
    select
      pts.ts,
      pts.total_usd,
      least(floor((extract(epoch from pts.ts) - sp.t0) / sp.len * sp.n), sp.n - 1) as b
    from pts
    cross join span sp
  )
  select distinct on (b) bucketed.ts, bucketed.total_usd
  from bucketed
  order by b, bucketed.ts desc;
$$;

revoke all on function public.portfolio_history(text, timestamptz, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.portfolio_history(text, timestamptz, timestamptz, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Schedule: daily at 04:17 UTC. cron.schedule upserts by job name, so re-running this is safe.
-- ---------------------------------------------------------------------------

select cron.schedule('fade-portfolio-retention', '17 4 * * *', $$select private.prune_portfolio_snapshots()$$);
