-- School isolation enforced by PostgreSQL, underneath the checks in the application.
--
-- The website signs in to the database as schoolpay_app. Row level security is on for every table (0008); this migration adds
-- the policies that role needs, so it only sees rows its current transaction has been given. src/lib/db.ts opens each statement
-- with one of the app_enter functions below; every setting is local to the transaction, so a pooled connection keeps nothing.
-- With no context, or an expired session, the policies match no rows at all.
--
-- The policies do nothing while the role still has BYPASSRLS. docs/TENANT_ISOLATION.md describes the switch and how to undo it.

-- ── The role ────────────────────────────────────────────────────────
-- Created without a password (it can't sign in until an administrator gives it one). An existing role is left as it is.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'schoolpay_app') then
    create role schoolpay_app nologin noinherit;
  end if;
exception when insufficient_privilege or duplicate_object or unique_violation then
  raise notice 'schoolpay_app was not created here: %', sqlerrm;
end $$;

-- ── Context ─────────────────────────────────────────────────────────
create or replace function app_scope() returns text language sql stable as $$ select coalesce(current_setting('app.scope', true), '') $$;
create or replace function app_school() returns int language sql stable as $$ select nullif(current_setting('app.school_id', true), '')::int $$;
create or replace function app_user() returns int language sql stable as $$ select nullif(current_setting('app.user_id', true), '')::int $$;
create or replace function app_is_family() returns boolean language sql stable as $$ select coalesce(current_setting('app.role', true), '') in ('parent','student') $$;

create or replace function app_set(p_scope text, p_school int, p_user int, p_role text) returns void language sql as $$
  select set_config('app.scope', p_scope, true), set_config('app.school_id', coalesce(p_school::text, ''), true),
    set_config('app.user_id', coalesce(p_user::text, ''), true), set_config('app.role', p_role, true);
$$;

-- A signed-in request: the school, person and role come from the session row, never from the caller.
create or replace function app_enter_session(p_session text) returns void language plpgsql security definer as $$
declare s record;
begin
  select u.id, u.school_id, u.role::text as role into s from sessions se join users u on u.id = se.user_id left join schools sc on sc.id = u.school_id
    where se.id = p_session and se.expires_at > now() and u.status = 'active' and (u.access_expires_on is null or u.access_expires_on >= current_date)
      and coalesce(sc.status, 'active') <> 'suspended';
  if not found then perform app_set('', null, null, '');
  elsif s.school_id is not null then perform app_set('school', s.school_id, s.id, s.role);
  elsif s.role = 'super_admin' then perform app_set('platform', null, s.id, s.role);
  else perform app_set('', null, null, '');
  end if;
end $$;
-- Work for one school that no person is doing right now: a job, or a payment whose attempt has been looked up.
create or replace function app_enter_school(p_school int) returns void language sql as $$ select app_set('school', p_school, null, 'system') $$;
-- The narrow scopes: signing in, the public website, and background jobs looking for work across schools.
create or replace function app_enter_scope(p_scope text) returns void language plpgsql as $$
begin
  if p_scope is null or p_scope not in ('auth','public','worker') then raise exception 'Unknown database scope' using errcode = 'invalid_parameter_value'; end if;
  perform app_set(p_scope, null, null, 'system');
end $$;

-- ── Questions that need more than one school to answer ──────────────
-- Each runs with the owner's rights and returns the smallest answer that does the job.
create or replace function app_family_students() returns int[] language sql stable security definer as $$
  select coalesce(array_agg(s.id), '{}') from students s left join guardians g on g.id = s.guardian_id
  where s.school_id = app_school() and (s.user_id = app_user() or g.user_id = app_user()) $$;
create or replace function app_family_guardians() returns int[] language sql stable security definer as $$
  select coalesce(array_agg(g.id), '{}') from guardians g where g.school_id = app_school()
    and (g.user_id = app_user() or exists (select 1 from students s where s.guardian_id = g.id and s.user_id = app_user())) $$;
-- Sign-in names are unique across the platform.
create or replace function email_in_use(p_email text) returns boolean language sql stable security definer as $$
  select exists (select 1 from users where lower(email) = lower(p_email)) or exists (select 1 from user_identities where value = lower(p_email)) $$;
create or replace function domain_in_use(p_domain text) returns boolean language sql stable security definer as $$
  select exists (select 1 from schools where lower(email_domain) = lower(p_domain) and id is distinct from app_school()) $$;
create or replace function login_by_student_id(p_uid text) returns int language sql stable security definer as $$
  select s.user_id from learners l join students s on s.learner_id = l.id where l.uid = p_uid and s.user_id is not null order by (s.status = 'active') desc, s.id desc limit 1 $$;
create or replace function student_uid_of(p_user int) returns text language sql stable security definer as $$
  select l.uid from students st join learners l on l.id = st.learner_id where st.user_id = p_user order by st.id desc limit 1 $$;
-- Transfer in: answers only when both the permanent ID and the date of birth are right.
create or replace function find_learner(p_uid text, p_dob date) returns table (id int, active_elsewhere boolean, here boolean) language sql stable security definer as $$
  select l.id, exists (select 1 from students s where s.learner_id = l.id and s.status = 'active'), exists (select 1 from students s where s.learner_id = l.id and s.school_id = app_school())
  from learners l where l.uid = p_uid and l.date_of_birth = p_dob $$;
-- A learner's admissions at every school, without another school's reasons or staff names.
create or replace function learner_history(p_student int) returns table (id bigint, event text, created_at timestamptz, effective_on date, reason text, actor text, school text, from_label text, to_label text, from_status text, to_status text)
language sql stable security definer as $$
  select e.id::bigint, e.event, e.created_at, e.effective_on, case when e.school_id = app_school() then e.reason else '' end, case when e.school_id = app_school() then u.name end, sc.name, fc.name || fs.name, tc.name || ts.name, e.from_status, e.to_status
  from enrollment_events e join students st on st.id = e.student_id join schools sc on sc.id = e.school_id left join users u on u.id = e.actor_id
  left join sections fs on fs.id = e.from_section_id left join classes fc on fc.id = fs.class_id
  left join sections ts on ts.id = e.to_section_id left join classes tc on tc.id = ts.class_id
  where st.learner_id = (select learner_id from students where students.id = p_student and students.school_id = app_school())
    and (e.school_id = app_school() or e.event in ('admitted','transferred_in','readmitted')) $$;
create or replace function notify_platform(p_title text, p_body text, p_link text) returns void language sql security definer as $$
  insert into notifications (user_id, title, body, link) select id, p_title, p_body, p_link from users where role = 'super_admin' and status = 'active' $$;
create or replace function application_school(p_token_hash text) returns int language sql stable security definer as $$
  select a.school_id from application_access_tokens k join applications a on a.id = k.application_id where k.token_hash = p_token_hash and k.used_at is null and k.expires_at > now() $$;
-- The printed code on a certificate is what lets anyone check it.
create or replace function document_school(p_code text) returns int language sql stable security definer as $$ select school_id from documents where upper(verify_code) = upper(p_code) limit 1 $$;
create or replace function platform_totals() returns table (schools int, students int, receipts int) language sql stable security definer as $$
  select (select count(*) from schools where status <> 'suspended')::int, (select count(*) from students where status = 'active')::int, (select count(*) from payments where status = 'completed')::int $$;
-- Counts the platform team sees about a tenant. They never see the students, families or money behind them.
create or replace function school_counts(p_school int) returns table (students int, staff int, campuses int, sections int, families int, devices int, last_sync timestamptz, gateways int, templates int, cross_links int)
language sql stable security definer as $$
  select (select count(*) from students where school_id = p_school and status = 'active')::int, (select count(*) from employees where school_id = p_school and status <> 'resigned')::int,
    (select count(*) from campuses where school_id = p_school and status = 'active')::int, (select count(*) from sections se join classes c on c.id = se.class_id where c.school_id = p_school)::int,
    (select count(*) from guardians where school_id = p_school and user_id is not null)::int, (select count(*) from biometric_devices where school_id = p_school)::int,
    (select max(verified_import_at) from biometric_devices where school_id = p_school), (select count(*) from payment_accounts where school_id = p_school and state = 'enabled')::int,
    (select count(*) from notification_templates where school_id = p_school and enabled)::int,
    (select count(*) from students s join guardians g on g.id = s.guardian_id where s.school_id = p_school and g.school_id <> s.school_id)::int
  where app_scope() = 'platform' or p_school = app_school() $$;

-- ── Numbers shared by every school ──────────────────────────────────
-- The next number used to be read from the highest one in the table, which a school can no longer see (and which two requests
-- could read at the same time). A sequence gives each request its own.
create sequence if not exists platform_invoice_no_seq;
select setval('platform_invoice_no_seq', greatest((select coalesce(max(nullif(regexp_replace(invoice_no, '\D', '', 'g'), '')::bigint), 0) from platform_invoices), (select last_value from platform_invoice_no_seq), 1),
  exists (select 1 from platform_invoices) or (select is_called from platform_invoice_no_seq));
create or replace function next_platform_invoice_no() returns text language sql as $$ select 'SP-INV-' || lpad(nextval('platform_invoice_no_seq')::text, 5, '0') $$;
-- Each school counts its own admission applications from 001, so the number is unique inside the school, not across all of them.
alter table applications drop constraint if exists applications_ref_no_key;
create unique index if not exists applications_school_ref_key on applications (school_id, ref_no);

-- Existing functions that write or check across schools. assign_institutional_email picks an address no other school uses.
do $$
declare f text;
begin
  foreach f in array array['students_identity()','students_history()','notifications_fan_out()','assign_institutional_email(int)','app_enter_session(text)','app_family_students()','app_family_guardians()','email_in_use(text)','domain_in_use(text)',
    'login_by_student_id(text)','student_uid_of(int)','find_learner(text,date)','learner_history(int)','notify_platform(text,text,text)','application_school(text)','document_school(text)','platform_totals()','school_counts(int)'] loop
    execute format('alter function %s security definer', f);
    execute format('alter function %s set search_path from current', f);
    execute format('revoke all on function %s from public', f);
  end loop;
end $$;

-- ── Policies ────────────────────────────────────────────────────────
do $$
declare
  t text; r record;
  -- How a row belongs to a school. Tables with a school_id column use it; these belong through another record.
  through constant jsonb := '{
    "schools": "id = (select app_school())",
    "learners": "exists (select 1 from students o where o.learner_id = learners.id and o.school_id = (select app_school()))",
    "sections": "exists (select 1 from classes o where o.id = sections.class_id and o.school_id = (select app_school()))",
    "section_subjects": "exists (select 1 from sections o where o.id = section_subjects.section_id)",
    "timetable_slots": "exists (select 1 from sections o where o.id = timetable_slots.section_id)",
    "application_checks": "exists (select 1 from applications o where o.id = application_checks.application_id)",
    "application_files": "exists (select 1 from applications o where o.id = application_files.application_id)",
    "application_access_tokens": "exists (select 1 from applications o where o.id = application_access_tokens.application_id)",
    "exam_marks": "exists (select 1 from exams o where o.id = exam_marks.exam_id and o.school_id = (select app_school()))",
    "exam_schedule": "exists (select 1 from exams o where o.id = exam_schedule.exam_id and o.school_id = (select app_school()))",
    "homework_submissions": "exists (select 1 from homework o where o.id = homework_submissions.homework_id and o.school_id = (select app_school()))",
    "invoice_lines": "exists (select 1 from invoices o where o.id = invoice_lines.invoice_id and o.school_id = (select app_school()))",
    "payslips": "exists (select 1 from payroll_runs o where o.id = payslips.run_id and o.school_id = (select app_school()))",
    "route_stops": "exists (select 1 from routes o where o.id = route_stops.route_id and o.school_id = (select app_school()))",
    "transport_assignments": "exists (select 1 from routes o where o.id = transport_assignments.route_id and o.school_id = (select app_school()))",
    "trip_boardings": "exists (select 1 from trips o where o.id = trip_boardings.trip_id and o.school_id = (select app_school()))",
    "support_replies": "exists (select 1 from support_tickets o where o.id = support_replies.ticket_id and o.school_id = (select app_school()))",
    "support_attachments": "exists (select 1 from support_tickets o where o.id = support_attachments.ticket_id and o.school_id = (select app_school()))",
    "biometric_staff_links": "exists (select 1 from biometric_devices o where o.id = biometric_staff_links.device_id and o.school_id = (select app_school()))",
    "notification_settings": "exists (select 1 from users o where o.id = notification_settings.user_id and o.school_id = (select app_school()))",
    "notifications": "exists (select 1 from users o where o.id = notifications.user_id and o.school_id = (select app_school()))",
    "sessions": "exists (select 1 from users o where o.id = sessions.user_id and o.school_id = (select app_school()))",
    "auth_tokens": "exists (select 1 from users o where o.id = auth_tokens.user_id and o.school_id = (select app_school()))",
    "backup_codes": "exists (select 1 from users o where o.id = backup_codes.user_id and o.school_id = (select app_school()))"
  }';
begin
  -- Start from a clean sheet, so this file can run again.
  for r in select tablename, policyname from pg_policies where schemaname = current_schema() and policyname like 'app\_%' loop
    execute format('drop policy %I on %I', r.policyname, r.tablename);
  end loop;

  for r in select c.table_name as name from information_schema.columns c join information_schema.tables b using (table_schema, table_name)
    where c.table_schema = current_schema() and c.column_name = 'school_id' and b.table_type = 'BASE TABLE' loop
    execute format('create policy app_school_rows on %I using (school_id = (select app_school())) with check (school_id = (select app_school()))', r.name);
  end loop;
  for t in select jsonb_object_keys(through) loop
    execute format('create policy app_school_rows on %I using (%s) with check (%2$s)', t, through->>t);
  end loop;

  -- The platform owner: tenants, billing, accounts, support and the audit log. No students, families, marks or school fees.
  foreach t in array array['schools','subscriptions','subscription_plans','platform_invoices','subscription_events','users','sessions','auth_tokens','backup_codes','user_identities','identity_counters',
    'audit_log','tenant_backups','restore_requests','signup_requests','contact_requests','support_tickets','support_replies','support_attachments','notifications','notification_deliveries','notification_settings',
    'campuses','academic_years','role_permissions'] loop
    execute format('create policy app_platform on %I using ((select app_scope()) = ''platform'') with check ((select app_scope()) = ''platform'')', t);
  end loop;
  foreach t in array array['school_settings','notification_jobs'] loop
    execute format('create policy app_platform on %I for select using ((select app_scope()) = ''platform'')', t);
  end loop;

  -- Signing in, resetting a password and activating an account, before anyone is known.
  foreach t in array array['users','sessions','auth_tokens','backup_codes'] loop
    execute format('create policy app_auth on %I using ((select app_scope()) = ''auth'') with check ((select app_scope()) = ''auth'')', t);
  end loop;
  foreach t in array array['schools','user_identities','subscriptions'] loop
    execute format('create policy app_auth on %I for select using ((select app_scope()) = ''auth'')', t);
  end loop;
  create policy app_auth on school_settings for select using ((select app_scope()) = 'auth' and key = 'security');

  -- The public website.
  create policy app_public on schools for select using ((select app_scope()) = 'public' and status <> 'suspended');
  create policy app_public on classes for select using ((select app_scope()) = 'public');
  create policy app_public on signup_requests for select using ((select app_scope()) = 'public');
  create policy app_public_add on signup_requests for insert with check ((select app_scope()) = 'public' and status = 'new');
  create policy app_public on contact_requests for select using ((select app_scope()) = 'public');
  create policy app_public_add on contact_requests for insert with check ((select app_scope()) = 'public');

  -- Background jobs find work across schools here, then enter one school at a time to do it.
  foreach t in array array['subscriptions','subscription_events','platform_invoices','notification_deliveries','payment_webhook_events'] loop
    execute format('create policy app_worker on %I using ((select app_scope()) = ''worker'') with check ((select app_scope()) = ''worker'')', t);
  end loop;
  foreach t in array array['schools','users','school_settings','notification_jobs','payment_intents'] loop
    execute format('create policy app_worker on %I for select using ((select app_scope()) = ''worker'')', t);
  end loop;
  create policy app_worker_edit on schools for update using ((select app_scope()) = 'worker');

  -- Shared by every scope, and by nobody without one.
  create policy app_read on subscription_plans for select using (true);
  create policy app_any on rate_limits using ((select app_scope()) <> '') with check ((select app_scope()) <> '');
  -- Anyone may add to the audit log about their own school or about no school; reading it follows the rules above.
  create policy app_add on audit_log for insert with check ((select app_scope()) in ('auth','worker') or ((select app_scope()) <> '' and school_id is null));

  -- Families: on top of the school, only their own children. Restrictive, so no other policy can widen it.
  create policy app_family on students as restrictive using (not (select app_is_family()) or id = any((select app_family_students())::int[]));
  create policy app_family on guardians as restrictive using (not (select app_is_family()) or id = any((select app_family_guardians())::int[]));
  foreach t in array array['invoices','payments','concessions','attendance','student_leave','student_enrollments','enrollment_events','result_holds','promotion_cases','exam_marks','homework_submissions'] loop
    execute format('create policy app_family on %I as restrictive using (not (select app_is_family()) or student_id = any((select app_family_students())::int[]))', t);
  end loop;
  create policy app_family on payment_intents as restrictive using (not (select app_is_family()) or exists (select 1 from invoices o where o.id = payment_intents.invoice_id));
  create policy app_family on payment_proofs as restrictive using (not (select app_is_family()) or exists (select 1 from payment_intents o where o.id = payment_proofs.intent_id));
  create policy app_family on refunds as restrictive using (not (select app_is_family()) or exists (select 1 from payments o where o.id = refunds.payment_id));
  -- The school's own books and staff records are not for families at all.
  foreach t in array array['cash_book','cash_handovers','expenses','finance_events','payment_exceptions','payment_webhook_events','payroll_runs','payslips','staff_attendance','leave_requests','ai_messages'] loop
    execute format('create policy app_family on %I as restrictive using (not (select app_is_family()))', t);
  end loop;
  -- Only for the website's role. Any other role that is not the owner, such as Supabase's public keys, still has no policy at all.
  if exists (select 1 from pg_roles where rolname = 'schoolpay_app') then
    for r in select tablename, policyname from pg_policies where schemaname = current_schema() and policyname like 'app\_%' loop
      execute format('alter policy %I on %I to schoolpay_app', r.policyname, r.tablename);
    end loop;
  end if;
end $$;

-- ── Rights ──────────────────────────────────────────────────────────
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'schoolpay_app') then
    execute format('grant usage on schema %I to schoolpay_app', current_schema());
    execute format('grant select, insert, update, delete on all tables in schema %I to schoolpay_app', current_schema());
    execute format('grant usage, select on all sequences in schema %I to schoolpay_app', current_schema());
    execute format('grant execute on all functions in schema %I to schoolpay_app', current_schema());
    execute format('alter default privileges in schema %I grant select, insert, update, delete on tables to schoolpay_app', current_schema());
    -- The list of applied migrations is for releases only.
    if to_regclass(format('%I.schema_migrations', current_schema())) is not null then execute format('revoke all on %I.schema_migrations from schoolpay_app', current_schema()); end if;
    execute format('alter default privileges in schema %I grant usage, select on sequences to schoolpay_app', current_schema());
    execute format('alter default privileges in schema %I grant execute on functions to schoolpay_app', current_schema());
  end if;
end $$;
