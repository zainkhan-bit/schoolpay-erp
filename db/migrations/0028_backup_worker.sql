alter table tenant_backups add column if not exists started_at timestamptz;
alter table tenant_backups add column if not exists attempt_id uuid;
alter table tenant_backups add column if not exists worker_note text;
alter table restore_requests add column if not exists approved_by integer references users(id) on delete set null;
alter table restore_requests add column if not exists approved_at timestamptz;
alter table restore_requests add column if not exists started_at timestamptz;
alter table restore_requests add column if not exists attempt_id uuid;
alter table restore_requests add column if not exists completed_at timestamptz;
alter table restore_requests add column if not exists staging_schema text;
alter table restore_requests add column if not exists worker_note text;
alter table restore_requests drop constraint if exists restore_requests_status_check;
alter table restore_requests add constraint restore_requests_status_check
  check (status in ('pending','approved','rejected','restoring','completed','failed'));
