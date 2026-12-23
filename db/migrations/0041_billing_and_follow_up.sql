-- SchoolPay's own subscription invoices say exactly what they are for, and scheduled jobs leave a trace so a missed run is noticed.

-- ── Subscription invoices (what a school owes SchoolPay) ────────────
-- The plan's name, the price and the service period are fixed when the invoice is made. A later change of the plan's price or name
-- doesn't alter an invoice a school already holds.
alter table platform_invoices add column if not exists plan_name text not null default '';
alter table platform_invoices add column if not exists period_start date;
alter table platform_invoices add column if not exists period_end date;
alter table platform_invoices add column if not exists void_reason text not null default '';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'platform_invoices_period_check' and conrelid = 'platform_invoices'::regclass) then
    alter table platform_invoices add constraint platform_invoices_period_check check (period_end >= period_start);
  end if;
end $$;
update platform_invoices i set plan_name = p.name from subscription_plans p where p.id = i.plan_id and i.plan_name = '';
-- Two billing runs at the same time can't issue the same renewal twice.
create unique index if not exists platform_invoices_one_renewal on platform_invoices (school_id, period_start) where kind = 'renewal' and status in ('open','overdue') and period_start is not null;

-- ── Payment follow-up ───────────────────────────────────────────────
alter table payment_exceptions drop constraint if exists payment_exceptions_kind_check;
alter table payment_exceptions add constraint payment_exceptions_kind_check check (kind in ('amount_mismatch','amount_unconfirmed','merchant_mismatch','currency_mismatch','reference_mismatch',
  'duplicate_reference','excess','unmatched','dispute','provider_refund','provider_reversal','no_answer'));

create table if not exists job_runs (
  id bigserial primary key,
  job text not null check (job in ('notifications','payments','subscriptions')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  result jsonb not null default '{}'
);
create index if not exists job_runs_latest_idx on job_runs (job, started_at desc);
alter table job_runs enable row level security;

-- When each job last finished well. No school data, so every workspace may show that payment checks are late.
create or replace function job_health() returns table (job text, last_ok timestamptz, last_started timestamptz, failed_since int) language sql stable security definer as $$
  select r.job, max(r.finished_at) filter (where r.ok), max(r.started_at),
    count(*) filter (where r.ok is distinct from true and r.started_at > coalesce((select max(o.started_at) from job_runs o where o.job = r.job and o.ok), '-infinity') and r.started_at < now() - interval '2 minutes')::int
  from job_runs r group by r.job $$;
do $$ begin
  execute format('alter function job_health() set search_path = %I, public', current_schema());
  revoke all on function job_health() from public;
  drop policy if exists app_worker on job_runs;
  drop policy if exists app_platform on job_runs;
  if exists (select 1 from pg_roles where rolname = 'schoolpay_app') then
    create policy app_worker on job_runs to schoolpay_app using ((select app_scope()) = 'worker') with check ((select app_scope()) = 'worker');
    create policy app_platform on job_runs for select to schoolpay_app using ((select app_scope()) = 'platform');
    grant execute on function job_health() to schoolpay_app;
    grant select, insert, update, delete on job_runs to schoolpay_app;
    grant usage, select on sequence job_runs_id_seq to schoolpay_app;
  end if;
end $$;
