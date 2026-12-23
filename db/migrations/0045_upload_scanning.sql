-- Every uploaded document waits in quarantine until a malware scanner has called it clean. docs/UPLOAD_SCANNING.md.
--
-- uploads       what was sent, by whom, and what the scanner said
-- upload_files  the bytes. The website can add them, but the database only hands them back once the scan is clean.
create table if not exists uploads (
  id bigserial primary key,
  school_id int not null references schools(id) on delete cascade,
  kind text not null check (kind in ('admission','support','payment_proof','import')),
  file_name text not null,
  size int not null,
  sha256 text not null,
  -- For an import: the batch whose file this one replaces.
  replaces_batch int,
  status text not null default 'pending' check (status in ('pending','clean','blocked','failed')),
  attempts int not null default 0,
  next_try_at timestamptz not null default now(),
  finding text not null default '',
  scanner text not null default '',
  created_by int references users(id) on delete set null,
  created_at timestamptz not null default now(),
  scanned_at timestamptz,
  reviewed_by int references users(id) on delete set null,
  reviewed_at timestamptz,
  -- The bytes are gone; the record of what happened stays.
  removed_at timestamptz
);
create index if not exists uploads_school_idx on uploads (school_id, status, created_at desc);
create index if not exists uploads_due_idx on uploads (next_try_at) where status = 'pending';
create index if not exists uploads_created_by_idx on uploads (created_by);
create index if not exists uploads_reviewed_by_idx on uploads (reviewed_by);
create table if not exists upload_files (
  upload_id bigint primary key references uploads(id) on delete cascade,
  data bytea not null
);
alter table uploads enable row level security;
alter table upload_files enable row level security;

alter table application_files add column if not exists upload_id bigint references uploads(id), alter column data drop not null;
alter table support_attachments add column if not exists upload_id bigint references uploads(id), alter column data drop not null;
alter table payment_proofs add column if not exists upload_id bigint references uploads(id), alter column data drop not null;
create index if not exists application_files_upload_idx on application_files (upload_id);
create index if not exists support_attachments_upload_idx on support_attachments (upload_id);
create index if not exists payment_proofs_upload_idx on payment_proofs (upload_id);

-- Bytes written to one of the three document tables are moved into quarantine by the database itself, so no code path, and no older
-- release after a rollback, can store a document that skips the scan.
create or replace function quarantine_upload() returns trigger language plpgsql as $$
declare v_school int; v_id bigint;
begin
  if new.data is null then return new; end if;
  if tg_argv[0] = 'admission' then select school_id into v_school from applications where id = new.application_id;
  elsif tg_argv[0] = 'support' then select school_id into v_school from support_tickets where id = new.ticket_id;
  else v_school := new.school_id; end if;
  v_id := nextval('uploads_id_seq');
  insert into uploads (id, school_id, kind, file_name, size, sha256, created_by) values (v_id, v_school, tg_argv[0], new.name, octet_length(new.data), encode(sha256(new.data), 'hex'), app_user());
  insert into upload_files (upload_id, data) values (v_id, new.data);
  new.upload_id := v_id; new.data := null;
  return new;
end $$;
drop trigger if exists application_files_quarantine on application_files;
drop trigger if exists support_attachments_quarantine on support_attachments;
drop trigger if exists payment_proofs_quarantine on payment_proofs;
create trigger application_files_quarantine before insert or update of data on application_files for each row execute function quarantine_upload('admission');
create trigger support_attachments_quarantine before insert or update of data on support_attachments for each row execute function quarantine_upload('support');
create trigger payment_proofs_quarantine before insert or update of data on payment_proofs for each row execute function quarantine_upload('payment_proof');
-- Documents stored before today have never been scanned, so they wait too.
update application_files set data = data where data is not null;
update support_attachments set data = data where data is not null;
update payment_proofs set data = data where data is not null;

-- Only the scanner decides. A signed-in request can ask for another scan or remove a file, never call it clean.
create or replace function uploads_guard() returns trigger language plpgsql as $$
begin
  if app_scope() not in ('', 'worker') and new.status <> 'pending' and (tg_op = 'INSERT' or new.status <> old.status) then
    raise exception 'Only the scanner can set this' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
drop trigger if exists uploads_guard on uploads;
create trigger uploads_guard before insert or update of status on uploads for each row execute function uploads_guard();

-- Tell the school office when a file was blocked or could not be checked, and the sender when it was blocked.
create or replace function uploads_notify() returns trigger language plpgsql security definer as $$
begin
  insert into notifications (user_id, title, body, link)
  select u.id, case new.status when 'blocked' then 'Upload blocked' else 'Upload could not be checked' end,
    left(new.file_name, 80) || case new.status when 'blocked' then ' was blocked by the malware scan.' else ' could not be scanned. Ask for another scan or remove it.' end,
    case when u.role = 'school_admin' then '/admin/uploads' end
  from users u where u.school_id = new.school_id and u.status = 'active' and (u.role = 'school_admin' or (new.status = 'blocked' and u.id = new.created_by));
  return null;
end $$;
drop trigger if exists uploads_notify on uploads;
create trigger uploads_notify after update of status on uploads for each row when (new.status in ('blocked','failed') and old.status <> new.status) execute function uploads_notify();

-- Retention, run with the scans. Records are kept, bytes are not:
--   no answer from a scanner for 2 days     → Scan failed, so somebody looks at it
--   blocked, or failed and left alone       → bytes removed after 30 days
--   a spreadsheet nobody went on with       → bytes removed after 7 days
--   a document whose record was deleted     → removed after a day
create or replace function clean_uploads() returns jsonb language plpgsql security definer as $$
declare v_late int; v_removed int; v_orphans int;
begin
  update uploads set status = 'failed', finding = 'No scanner answered', scanned_at = now() where status = 'pending' and coalesce(reviewed_at, created_at) < now() - interval '2 days' and next_try_at < now() - interval '1 hour';
  get diagnostics v_late = row_count;
  with gone as (update uploads set removed_at = now() where removed_at is null and
    ((status in ('blocked','failed') and scanned_at < now() - interval '30 days') or (kind = 'import' and created_at < now() - interval '7 days')) returning id)
  delete from upload_files f using gone where f.upload_id = gone.id;
  get diagnostics v_removed = row_count;
  delete from uploads u where kind <> 'import' and created_at < now() - interval '1 day' and not exists (select 1 from application_files x where x.upload_id = u.id)
    and not exists (select 1 from support_attachments x where x.upload_id = u.id) and not exists (select 1 from payment_proofs x where x.upload_id = u.id);
  get diagnostics v_orphans = row_count;
  return jsonb_build_object('unanswered', v_late, 'removed', v_removed, 'orphans', v_orphans);
end $$;

create or replace function upload_signals() returns jsonb language sql stable security definer as $$
  select jsonb_build_object('waiting', count(*) filter (where status = 'pending' and coalesce(reviewed_at, created_at) < now() - interval '30 minutes'), 'oldest', min(coalesce(reviewed_at, created_at)) filter (where status = 'pending' and coalesce(reviewed_at, created_at) < now() - interval '30 minutes'),
    'failed', count(*) filter (where status = 'failed' and removed_at is null), 'failed_since', min(scanned_at) filter (where status = 'failed' and removed_at is null))
  from uploads where status in ('pending','failed') $$;

do $$
declare p text;
begin
  foreach p in array array['uploads_notify()','clean_uploads()','upload_signals()'] loop
    execute format('alter function %s set search_path = %I, public', p, current_schema());
    execute format('revoke all on function %s from public', p);
  end loop;
  for p in select policyname || '|' || tablename from pg_policies where schemaname = current_schema() and tablename in ('uploads','upload_files') loop
    execute format('drop policy %I on %I', split_part(p, '|', 1), split_part(p, '|', 2));
  end loop;
  if exists (select 1 from pg_roles where rolname = 'schoolpay_app') then
    create policy app_school_rows on uploads to schoolpay_app using (school_id = (select app_school())) with check (school_id = (select app_school()));
    create policy app_worker on uploads to schoolpay_app using ((select app_scope()) = 'worker') with check ((select app_scope()) = 'worker');
    -- The platform team sees the files of support tickets and nothing else.
    create policy app_platform on uploads to schoolpay_app using ((select app_scope()) = 'platform' and kind = 'support') with check ((select app_scope()) = 'platform' and kind = 'support');
    -- Families: their own uploads, and what support sent them (the page checks whose ticket it is).
    create policy app_family on uploads as restrictive to schoolpay_app using (not (select app_is_family()) or created_by = (select app_user()) or kind = 'support');
    -- The bytes follow the record: whoever can't see the record can't see the file, and nobody but the scanner sees it before it is clean.
    create policy app_worker on upload_files to schoolpay_app using ((select app_scope()) = 'worker') with check ((select app_scope()) = 'worker');
    create policy app_clean on upload_files for select to schoolpay_app using (exists (select 1 from uploads u where u.id = upload_files.upload_id and u.status = 'clean'));
    create policy app_add on upload_files for insert to schoolpay_app with check (exists (select 1 from uploads u where u.id = upload_files.upload_id and u.status = 'pending'));
    grant select, insert, update, delete on uploads, upload_files to schoolpay_app;
    grant usage, select on sequence uploads_id_seq to schoolpay_app;
    grant execute on function quarantine_upload(), uploads_guard(), clean_uploads(), upload_signals() to schoolpay_app;
  end if;
end $$;

-- Staff can remove a file they can see, also one that is blocked and that they can't read. A deletion has to read the row first,
-- which the policies above don't allow, so it goes through this function.
create or replace function remove_upload(p_id bigint) returns boolean language plpgsql security definer as $$
begin
  if app_school() is null or app_is_family() then return false; end if;
  update uploads set removed_at = now(), reviewed_by = app_user(), reviewed_at = now() where id = p_id and school_id = app_school() and removed_at is null;
  if not found then return false; end if;
  delete from upload_files where upload_id = p_id;
  return true;
end $$;
do $$ begin
  execute format('alter function remove_upload(bigint) set search_path = %I, public', current_schema());
  revoke all on function remove_upload(bigint) from public;
  if exists (select 1 from pg_roles where rolname = 'schoolpay_app') then grant execute on function remove_upload(bigint) to schoolpay_app; end if;
end $$;

alter table job_runs drop constraint if exists job_runs_job_check;
alter table job_runs add constraint job_runs_job_check check (job in ('notifications','payments','subscriptions','uploads'));
