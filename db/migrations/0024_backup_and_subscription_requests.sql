create table if not exists tenant_backups (
  id bigserial primary key,
  school_id integer not null references schools(id) on delete cascade,
  requested_by integer references users(id) on delete set null,
  requested_at timestamptz not null default now(),
  status text not null default 'requested' check (status in ('requested','running','verified','failed','expired')),
  storage_ref text,
  checksum text,
  schema_version text,
  captured_at timestamptz,
  verified_at timestamptz,
  check (status <> 'verified' or (
    storage_ref is not null and checksum is not null and schema_version is not null
    and captured_at is not null and verified_at is not null
  ))
);
alter table tenant_backups enable row level security;
create unique index if not exists tenant_backups_open_idx on tenant_backups(school_id)
where status in ('requested','running');
alter table restore_requests add column if not exists backup_id bigint references tenant_backups(id) on delete set null;
create unique index if not exists restore_requests_verified_pending_idx on restore_requests(school_id)
where status = 'pending' and backup_id is not null;

alter table platform_invoices add column if not exists requested_plan_id integer references subscription_plans(id);
alter table platform_invoices add column if not exists requested_billing_cycle text check (requested_billing_cycle in ('monthly','yearly'));
alter table platform_invoices add column if not exists settlement_reference text;
create unique index if not exists platform_invoices_pending_plan_idx on platform_invoices(school_id)
where requested_plan_id is not null and status in ('open','overdue');

-- Preserve pre-merge plan requests and do not apply their settled plans a second time.
update platform_invoices set plan_id = requested_plan_id, billing_cycle = requested_billing_cycle,
  months = case when requested_billing_cycle = 'yearly' then 12 else 1 end, kind = 'upgrade',
  applied_at = case when status = 'paid' then coalesce(paid_on::timestamptz, now()) else applied_at end
where requested_plan_id is not null and plan_id is null;
