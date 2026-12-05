-- SaaS commercial engine: configurable plan limits, grace periods, invoice-driven renewals and a
-- subscription history. Data is never deleted when a subscription lapses; the school becomes read-only.

alter table subscription_plans add column if not exists price_yearly numeric(12,2);
alter table subscription_plans add column if not exists max_staff int;
alter table subscription_plans add column if not exists max_storage_mb int;
alter table subscription_plans add column if not exists trial_days int not null default 14 check (trial_days between 0 and 90);
alter table subscription_plans add column if not exists grace_days int not null default 7 check (grace_days between 0 and 60);

-- Sensible defaults for the existing demo plans (staff roughly one per 12 students; 2 GB per 1,000 students).
update subscription_plans set max_staff = greatest(15, max_students / 12) where max_staff is null;
update subscription_plans set max_storage_mb = greatest(1024, max_students * 2) where max_storage_mb is null;
update subscription_plans set price_yearly = price_monthly * 10 where price_yearly is null;

alter table subscriptions add column if not exists cancelled_at timestamptz;
alter table subscriptions add column if not exists cancel_at_period_end boolean not null default false;
alter table subscriptions add column if not exists pending_plan_id int references subscription_plans(id);
create unique index if not exists subscriptions_school_key on subscriptions(school_id);

-- A platform invoice says what it pays for; the subscription only renews once it is paid.
alter table platform_invoices add column if not exists plan_id int references subscription_plans(id);
alter table platform_invoices add column if not exists billing_cycle text check (billing_cycle in ('monthly','yearly'));
alter table platform_invoices add column if not exists months int check (months between 1 and 36);
alter table platform_invoices add column if not exists applied_at timestamptz;
alter table platform_invoices add column if not exists kind text not null default 'renewal' check (kind in ('renewal','upgrade','manual'));

create table if not exists subscription_events (
  id bigserial primary key,
  school_id int not null references schools(id) on delete cascade,
  event text not null,
  from_status text,
  to_status text,
  plan_id int,
  details jsonb not null default '{}',
  actor_id int,
  created_at timestamptz not null default now()
);
create index if not exists subscription_events_school_idx on subscription_events(school_id, created_at desc);

create or replace function subscriptions_log() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    insert into subscription_events (school_id, event, to_status, plan_id, details)
    values (new.school_id, 'created', new.status, new.plan_id, jsonb_build_object('renews_on', new.renews_on, 'cycle', new.billing_cycle));
  elsif new.status is distinct from old.status or new.plan_id is distinct from old.plan_id or new.renews_on is distinct from old.renews_on then
    insert into subscription_events (school_id, event, from_status, to_status, plan_id, details)
    values (new.school_id,
      case when new.plan_id is distinct from old.plan_id then 'plan_changed' when new.status is distinct from old.status then 'status_changed' else 'renewed' end,
      old.status, new.status, new.plan_id,
      jsonb_build_object('renews_on', new.renews_on, 'previous_renews_on', old.renews_on, 'previous_plan', old.plan_id, 'cycle', new.billing_cycle));
  end if;
  return null;
end $$;
drop trigger if exists subscriptions_log on subscriptions;
create trigger subscriptions_log after insert or update on subscriptions for each row execute function subscriptions_log();

alter table subscription_events enable row level security;
