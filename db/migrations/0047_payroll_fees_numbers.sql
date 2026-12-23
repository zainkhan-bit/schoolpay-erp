-- Payroll that belongs to its month, fee lines that know what they cover, and numbers that keep growing.

-- ── Payroll ─────────────────────────────────────────────────────────
-- What each deduction was for, so a payslip shows what was really taken.
alter table payslips add column if not exists tax numeric(12,2) not null default 0;
alter table payslips add column if not exists absence_days int not null default 0;
alter table payslips add column if not exists absence_deduction numeric(12,2) not null default 0;
-- A payslip that was held is paid on its own day, after the rest of its run.
alter table payslips add column if not exists paid_on date;
-- Slips made until now took 5% of the basic salary, and the rest for absences.
update payslips set tax = least(deductions, round(basic * 0.05)), absence_deduction = greatest(0, deductions - round(basic * 0.05)) where deductions > 0 and tax = 0 and absence_deduction = 0;
update payslips p set paid_on = r.paid_on from payroll_runs r where r.id = p.run_id and p.status = 'paid' and p.paid_on is null;

-- ── Fees ────────────────────────────────────────────────────────────
-- The month, term or year a line was billed for, so no head is billed twice for the same time. Empty on lines from before.
alter table invoice_lines add column if not exists covers text;
alter table invoice_lines add column if not exists fee_id int references fee_structures(id) on delete set null;
create index if not exists invoice_lines_fee_idx on invoice_lines (fee_id) where fee_id is not null;

-- ── Numbers that grow past their padding ────────────────────────────
-- lpad() also cuts: past 99,999 it returned the same first five digits again and again.
create or replace function new_learner_uid(on_date date default current_date) returns text language plpgsql as $$
declare body text; n text := nextval('learner_uid_seq')::text;
begin
  body := to_char(coalesce(on_date, current_date), 'YY') || lpad(n, greatest(5, length(n)), '0');
  return body || luhn_digit(body)::text;
end $$;
create or replace function next_platform_invoice_no() returns text language sql as $$
  select 'SP-INV-' || lpad(n::text, greatest(5, length(n::text)), '0') from (select nextval('platform_invoice_no_seq') as n) x $$;
create or replace function assign_institutional_email(p_user int) returns text language plpgsql security definer as $$
declare u record; dom text; addr text; aud text; pre text; n int; tries int := 0; student_uid text;
begin
  select us.id, us.school_id, us.role::text as role, sc.slug, sc.email_domain into u
    from users us join schools sc on sc.id = us.school_id where us.id = p_user;
  if not found then return null; end if;
  select value into addr from user_identities where user_id = p_user and status = 'active' and kind = 'institutional_email' order by id limit 1;
  if addr is not null then return addr; end if;
  dom := coalesce(nullif(u.email_domain, ''), left(regexp_replace(u.slug, '[^a-z0-9-]', '', 'g'), 40) || '.schoolpay.pk');
  if u.role = 'student' then
    select l.uid into student_uid from students s join learners l on l.id = s.learner_id where s.user_id = p_user order by (s.status = 'active') desc, s.id desc limit 1;
    if student_uid is null then return null; end if;
    addr := student_uid || '@students.' || dom;
    if exists (select 1 from user_identities where value = addr) or exists (select 1 from users where lower(email) = addr and id <> p_user) then return null; end if;
  else
    aud := case when u.role = 'parent' then 'parents' else 'staff' end;
    pre := case u.role when 'parent' then 'parent' when 'school_admin' then 'adm' when 'teacher' then 'tch' when 'accountant' then 'acc'
      when 'hr_officer' then 'hr' when 'librarian' then 'lib' when 'transport_manager' then 'trn' when 'coordinator' then 'crd' else 'stf' end;
    loop
      n := next_identity_counter(u.school_id, aud);
      addr := pre || lpad(n::text, greatest(5, length(n::text)), '0') || '@' || aud || '.' || dom;
      exit when not exists (select 1 from user_identities where value = addr) and not exists (select 1 from users where lower(email) = addr and id <> p_user);
      tries := tries + 1;
      if tries > 50 then return null; end if;
    end loop;
  end if;
  insert into user_identities (user_id, school_id, kind, value) values (p_user, u.school_id, 'institutional_email', addr);
  return addr;
end $$;

-- ── Plan limits ─────────────────────────────────────────────────────
create or replace function school_counts(p_school int) returns table (students int, staff int, campuses int, sections int, families int, devices int, last_sync timestamptz, gateways int, templates int, cross_links int)
language sql stable security definer as $$
  select (select count(*) from students where school_id = p_school and status = 'active')::int, 
    -- People who work at the school: employee records, and logins of staff who have none.
    ((select count(*) from employees where school_id = p_school and status <> 'resigned')
      + (select count(*) from users u where u.school_id = p_school and u.role::text not in ('parent','student','super_admin') and u.status <> 'disabled'
          and not exists (select 1 from employees e where e.user_id = u.id)))::int,
    (select count(*) from campuses where school_id = p_school and status = 'active')::int, (select count(*) from sections se join classes c on c.id = se.class_id where c.school_id = p_school)::int,
    (select count(*) from guardians where school_id = p_school and user_id is not null)::int, (select count(*) from biometric_devices where school_id = p_school)::int,
    (select max(verified_import_at) from biometric_devices where school_id = p_school), (select count(*) from payment_accounts where school_id = p_school and state = 'enabled')::int,
    (select count(*) from notification_templates where school_id = p_school and enabled)::int,
    (select count(*) from students s join guardians g on g.id = s.guardian_id where s.school_id = p_school and g.school_id <> s.school_id)::int
  where app_scope() = 'platform' or p_school = app_school() $$;

do $$
declare f text;
begin
  foreach f in array array['assign_institutional_email(int)','school_counts(int)'] loop
    execute format('alter function %s set search_path = %I, public', f, current_schema());
    execute format('revoke all on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'schoolpay_app') then execute format('grant execute on function %s to schoolpay_app', f); end if;
  end loop;
end $$;
