create table if not exists scheduled_report_runs (
  id bigserial primary key,
  school_id integer not null references schools(id) on delete cascade,
  scheduled_for timestamptz not null,
  date_from date not null,
  date_to date not null,
  report_keys text[] not null,
  created_at timestamptz not null default now(),
  unique (school_id, scheduled_for)
);
alter table scheduled_report_runs enable row level security;

alter table notification_deliveries add column if not exists report_run_id bigint references scheduled_report_runs(id) on delete cascade;
create unique index if not exists notification_deliveries_report_run_user_idx
  on notification_deliveries (report_run_id, user_id) where report_run_id is not null;

update school_settings
set value = value || '{"active": false, "recipientIds": [], "legacyRecipients": true}'::jsonb
where key = 'scheduled_report' and not (value ? 'recipientIds');
