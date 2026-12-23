-- The scheduler inside the database signs in with a key it makes itself (scripts/supabase-scheduler.sql), so nobody has to copy a secret
-- between two services. Only the key's fingerprint is kept here; the key itself stays in the database's vault.
create table if not exists scheduler_keys (
  name text primary key,
  key_hash text not null check (key_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
alter table scheduler_keys enable row level security;

-- The website may ask whether a fingerprint is right. It sees no row of the list and can't change it.
create or replace function scheduler_key_ok(p_hash text) returns boolean language sql stable security definer as $$
  select exists (select 1 from scheduler_keys where key_hash = p_hash) $$;
do $$ begin
  execute format('alter function scheduler_key_ok(text) set search_path = %I, public', current_schema());
  revoke all on function scheduler_key_ok(text) from public;
  revoke all on table scheduler_keys from public;
  if exists (select 1 from pg_roles where rolname = 'schoolpay_app') then
    revoke all on table scheduler_keys from schoolpay_app;
    grant select on table scheduler_keys to schoolpay_app;
    drop policy if exists app_nobody on scheduler_keys;
    create policy app_nobody on scheduler_keys for select to schoolpay_app using (false);
    grant execute on function scheduler_key_ok(text) to schoolpay_app;
  end if;
end $$;
