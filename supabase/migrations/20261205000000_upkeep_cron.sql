-- Devnet upkeep without a terminal (2026-12-05): /api/cron/upkeep tops up the faucet, keeper and admin wallets
-- from whichever of them holds spare SOL (QuickNode claims land on the keeper) and keeps six KOL battles taking
-- bets, created by the admin wallet. The route refuses mainnet.
-- Cron: fade-upkeep, every 5 min at :02, :07, ... (off the minute fade-rolling runs) -> POST
-- {site_url}/api/cron/upkeep (x-cron-secret), through private.cron_post from 20261203000200_cron.sql.

-- cron.schedule upserts by job name, so re-running this is safe.
select cron.schedule('fade-upkeep', '2-59/5 * * * *', $$select private.cron_post('/api/cron/upkeep')$$);
