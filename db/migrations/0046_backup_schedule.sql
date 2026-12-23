-- Scheduled school backups: which key sealed a file, where its second copy is, and when the retention rules let it go.
alter table tenant_backups add column if not exists key_id text;
alter table tenant_backups add column if not exists size_bytes bigint;
-- Null: no second place is set up. 'ok' or 'failed' otherwise; a failed copy is tried again on the next run.
alter table tenant_backups add column if not exists copy_state text check (copy_state in ('ok','failed'));
alter table tenant_backups add column if not exists expired_at timestamptz;
create index if not exists tenant_backups_school_idx on tenant_backups (school_id, status, captured_at desc);

create or replace function backup_signals() returns jsonb language sql stable security definer as $$
  with s as (select s.id, (select max(verified_at) from tenant_backups b where b.school_id = s.id and b.status = 'verified') as last
    from schools s where s.status in ('active','trial') and s.created_at < now() - interval '26 hours')
  select jsonb_build_object('schools', count(*), 'missing', count(*) filter (where last is null or last < now() - interval '26 hours'), 'oldest', min(last),
    'copies_failed', (select count(*) from tenant_backups where status = 'verified' and copy_state = 'failed')) from s $$;
do $$ begin
  execute format('alter function backup_signals() set search_path = %I, public', current_schema());
  revoke all on function backup_signals() from public;
  if exists (select 1 from pg_roles where rolname = 'schoolpay_app') then grant execute on function backup_signals() to schoolpay_app; end if;
end $$;
