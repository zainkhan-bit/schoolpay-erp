-- The main scheduler: runs the scheduled jobs from inside the Supabase database. Paste into the SQL editor of the project the website uses,
-- once per environment, after migration 0051. Set the two values in the first statement; there is no secret to fill in.
-- The database makes its own key: the key stays in Supabase Vault, and the website only knows its fingerprint. Running this again makes a new one.
create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
declare
  site text := 'https://schoolpay-erp.vercel.app'; -- the website's address, without a slash at the end
  app_schema text := 'schoolpay';                  -- DB_SCHEMA of the website
  key text := 'spk_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  delete from vault.secrets where name in ('schoolpay_site', 'schoolpay_scheduler_key');
  perform vault.create_secret(site, 'schoolpay_site');
  perform vault.create_secret(key, 'schoolpay_scheduler_key');
  execute format('insert into %I.scheduler_keys (name, key_hash) values (''database'', $1) on conflict (name) do update set key_hash = excluded.key_hash, created_at = now()', app_schema)
    using encode(sha256(convert_to(key, 'UTF8')), 'hex');
end $$;

create or replace function public.schoolpay_run_job(job text) returns bigint language sql security definer set search_path = '' as $$
  select net.http_get(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'schoolpay_site') || '/api/cron/' || job,
    headers := jsonb_build_object('authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'schoolpay_scheduler_key')),
    timeout_milliseconds := 60000) $$;
-- Starts a workflow on GitHub on time. GitHub's own schedule can be hours late. Does nothing until the vault holds 'schoolpay_github_token':
-- a fine-grained token for this one repository with the single permission "Actions: read and write" (docs/MONITORING.md).
create or replace function public.schoolpay_run_workflow(file text) returns bigint language sql security definer set search_path = '' as $$
  select net.http_post(
    url := 'https://api.github.com/repos/zainkhan-bit/schoolpay-erp/actions/workflows/' || file || '/dispatches',
    body := '{"ref":"main"}'::jsonb,
    headers := jsonb_build_object('authorization', 'Bearer ' || s.decrypted_secret, 'accept', 'application/vnd.github+json', 'content-type', 'application/json', 'user-agent', 'schoolpay-scheduler'),
    timeout_milliseconds := 20000)
  from vault.decrypted_secrets s where s.name = 'schoolpay_github_token' $$;
revoke all on function public.schoolpay_run_job(text), public.schoolpay_run_workflow(text) from public, anon, authenticated;

-- Payments that wait for the provider's answer, and messages.
select cron.schedule('schoolpay-payments', '*/5 * * * *', $$select public.schoolpay_run_job('payments')$$);
select cron.schedule('schoolpay-notifications', '2-59/5 * * * *', $$select public.schoolpay_run_job('notifications')$$);
-- 01:10 in Pakistan (20:10 UTC): trials, renewals, overdue invoices and late fees.
select cron.schedule('schoolpay-subscriptions', '10 20 * * *', $$select public.schoolpay_run_job('subscriptions')$$);
-- The work that needs a machine: GitHub lends one.
select cron.schedule('schoolpay-monitor', '*/5 * * * *', $$select public.schoolpay_run_workflow('monitor.yml')$$);
select cron.schedule('schoolpay-scan-uploads', '*/10 * * * *', $$select public.schoolpay_run_workflow('scan-uploads.yml')$$);
-- pg_cron keeps a line about every run; a week is enough.
select cron.schedule('schoolpay-forget-runs', '30 21 * * *', $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$);

-- Check:   select jobname, schedule, active from cron.job;
--          select status_code, error_msg, created from net._http_response order by created desc limit 10;
-- GitHub:  select vault.create_secret('<the token>', 'schoolpay_github_token');   run it in the SQL editor, never in a chat
-- Stop:    select cron.unschedule('schoolpay-payments');
