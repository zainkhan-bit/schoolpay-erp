-- The synthetic school the outside monitor signs in to: one invented student, no real person. Addresses end in .invalid and can receive nothing.
-- Run by scripts/monitor-setup.ts, or on Supabase in the SQL editor after: set search_path = schoolpay, public;
-- Running it again puts back what is missing. The accounts get no usable password here: the monitor receives a new one for each round
-- (src/app/api/monitor/accounts), or monitor-setup.ts sets one.
do $$
declare school int; parent int; cls int; section int; subject int; guardian int; student int; exam int; who text;
begin
  perform pg_advisory_xact_lock(hashtext('monitor-setup'));
  select id into school from schools where slug = 'schoolpay-monitoring';
  -- The largest plan without an invoice, so its subscription never lapses.
  if school is null then insert into schools (name, slug, plan_id, setup_completed_at) select 'SchoolPay monitoring (not a real school)', 'schoolpay-monitoring', max(id), now() from subscription_plans returning id into school; end if;
  insert into subscriptions (school_id, plan_id, status, renews_on, amount) select school, plan_id, 'active', '2099-12-31', 0 from schools where id = school and not exists (select 1 from subscriptions where school_id = school);
  foreach who in array array['parent', 'accountant'] loop
    insert into users (school_id, name, email, password_hash, role, onboarded_at, activated_at) select school, 'Monitor ' || initcap(who), who || '@monitor.schoolpay.invalid', '!', who::user_role, now(), now()
      where not exists (select 1 from users where email = who || '@monitor.schoolpay.invalid');
  end loop;
  select id into parent from users where email = 'parent@monitor.schoolpay.invalid';
  insert into academic_years (school_id, name, starts_on, ends_on, current_term, is_current) select school, 'Monitoring', '2026-01-01', '2099-12-31', 'Term 1', true where not exists (select 1 from academic_years where school_id = school);
  select id into cls from classes where school_id = school limit 1;
  if cls is null then insert into classes (school_id, name, grade_level) values (school, 'Monitor Class', 1) returning id into cls; end if;
  select id into section from sections where class_id = cls limit 1;
  if section is null then insert into sections (class_id, name, capacity) values (cls, 'A', 5) returning id into section; end if;
  select id into subject from subjects where school_id = school limit 1;
  if subject is null then insert into subjects (school_id, name, code) values (school, 'Monitor Subject', 'MON') returning id into subject; end if;
  select id into guardian from guardians where school_id = school limit 1;
  if guardian is null then insert into guardians (school_id, user_id, name) values (school, parent, 'Monitor Parent') returning id into guardian; end if;
  select id into student from students where school_id = school limit 1;
  if student is null then insert into students (school_id, admission_no, full_name, gender, section_id, guardian_id, roll_no, joined_on) values (school, 'MON-1', 'Monitor Student', 'female', section, guardian, 1, '2026-01-01') returning id into student; end if;
  insert into invoices (school_id, student_id, invoice_no, period, issued_on, due_on, amount) select school, student, 'MONITOR-1', 'Monitoring', '2026-01-01', '2099-12-31', 1 where not exists (select 1 from invoices where school_id = school);
  select id into exam from exams where school_id = school limit 1;
  if exam is null then insert into exams (school_id, name, term, starts_on, ends_on, status) values (school, 'Monitor Examination', 'Term 1', '2026-01-05', '2026-01-09', 'marking') returning id into exam; end if;
  insert into exam_marks (exam_id, student_id, subject_id, marks, max_marks) select exam, student, subject, 90, 100 where not exists (select 1 from exam_marks where exam_id = exam);
  update exams set status = 'published' where id = exam and status <> 'published';
end $$;
