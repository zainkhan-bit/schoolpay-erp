-- Runs the scheduled jobs from Supabase. Paste into the SQL editor of the project the website uses, once per environment.
-- Replace the two values below first. The secret goes into Supabase Vault, not into the job's text.
--   https://YOUR-SITE     the website's address, without a slash at the end
--   YOUR-CRON-SECRET      the same value as CRON_SECRET in the website's settings
create extension if not exists pg_cron;
create extension if not exists pg_net;
select vault.create_secret('https://YOUR-SITE', 'schoolpay_site');
select vault.create_secret('YOUR-CRON-SECRET', 'schoolpay_cron_secret');

create or replace function public.schoolpay_run_job(job text) returns bigint language sql security definer set search_path = '' as $$
  select net.http_get(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'schoolpay_site') || '/api/cron/' || job,
    headers := jsonb_build_object('authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'schoolpay_cron_secret')),
    timeout_milliseconds := 60000) $$;
revoke all on function public.schoolpay_run_job(text) from public, anon, authenticated;

-- Payments that wait for the provider's answer: every minute. An attempt is only asked about when its own next check is due.
select cron.schedule('schoolpay-payments', '* * * * *', $$select public.schoolpay_run_job('payments')$$);
select cron.schedule('schoolpay-notifications', '*/5 * * * *', $$select public.schoolpay_run_job('notifications')$$);
-- 01:10 in Pakistan (20:10 UTC): trials, renewals, overdue invoices and late fees.
select cron.schedule('schoolpay-subscriptions', '10 20 * * *', $$select public.schoolpay_run_job('subscriptions')$$);

-- Check:   select jobname, schedule, active from cron.job;
--          select status_code, left(content, 200), created from net._http_response order by created desc limit 10;
-- Stop:    select cron.unschedule('schoolpay-payments');
