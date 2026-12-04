-- Cron jobs (pg_cron + pg_net), every minute, each a POST with the x-cron-secret header:
--   fade-keeper-settle -> {site_url}/api/keeper/settle   (settles expired battles)
--   fade-live-ticks    -> {site_url}/api/live/ticks      (one price_ticks row per asset)
-- The site URL and secret live in Vault, so they can be set (or rotated) after deploy:
--   select private.set_cron_config('https://your-domain', '<same value as CRON_SECRET>');
-- Until both are set every job is a no-op.

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

create extension if not exists pg_net with schema extensions;

-- Not exposed through the Data API (only public / graphql_public are).
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- Upserts the two Vault secrets the jobs read.
create or replace function private.set_cron_config(p_site_url text, p_cron_secret text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if coalesce(p_site_url, '') !~ '^https?://' then
    raise exception 'site url must start with http:// or https://';
  end if;
  if coalesce(length(p_cron_secret), 0) < 16 then
    raise exception 'cron secret must be at least 16 characters';
  end if;

  select id into v_id from vault.secrets where name = 'fade_site_url';
  if v_id is null then
    perform vault.create_secret(p_site_url, 'fade_site_url', 'FADE site origin for cron jobs');
  else
    perform vault.update_secret(v_id, p_site_url);
  end if;

  select id into v_id from vault.secrets where name = 'fade_cron_secret';
  if v_id is null then
    perform vault.create_secret(p_cron_secret, 'fade_cron_secret', 'x-cron-secret for FADE cron routes');
  else
    perform vault.update_secret(v_id, p_cron_secret);
  end if;
end;
$$;

-- Fire-and-forget POST to {site_url}{p_path}. pg_net is async; responses land in
-- net._http_response (kept 6h). Returns the pg_net request id, or null when unconfigured.
create or replace function private.cron_post(p_path text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'fade_site_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'fade_cron_secret';
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    return null;
  end if;

  return net.http_post(
    url := rtrim(v_url, '/') || p_path,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    timeout_milliseconds := 55000
  );
end;
$$;

revoke all on function private.set_cron_config(text, text) from public, anon, authenticated;
revoke all on function private.cron_post(text) from public, anon, authenticated;

-- cron.schedule upserts by job name, so re-running this file is safe.
select cron.schedule('fade-keeper-settle', '* * * * *', $$select private.cron_post('/api/keeper/settle')$$);
select cron.schedule('fade-live-ticks', '* * * * *', $$select private.cron_post('/api/live/ticks')$$);
