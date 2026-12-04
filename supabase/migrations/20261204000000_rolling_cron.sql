-- 1H BLITZ on devnet without a terminal (2026-12-04): /api/cron/rolling keeps one keeper-created hourly battle
-- taking bets on SOL, BTC and ETH, as scripts/rolling-markets.ts does in hourly mode (no house seeding, no claims).
-- The route refuses mainnet and creates nothing while the keeper holds under 0.01 SOL.
-- Cron: fade-rolling, every 5 min -> POST {site_url}/api/cron/rolling (x-cron-secret),
-- through private.cron_post from 20261203000200_cron.sql.

-- cron.schedule upserts by job name, so re-running this is safe.
select cron.schedule('fade-rolling', '*/5 * * * *', $$select private.cron_post('/api/cron/rolling')$$);
