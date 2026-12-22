// Fills a disposable database with synthetic schools for scripts/load-test.mjs. Needs a migrated and seeded local database.
//   DATABASE_URL=postgres://…@localhost/… node scripts/load-seed.mjs [schools=10] [students per school=810]
// Every school: 10 classes with 3 sections, a teacher per section, 3 accountants, 6 months of invoices and payments,
// 60 school days of attendance and one published exam in 6 subjects. All names are invented by numbering.
import postgres from "postgres";

const url = process.env.DATABASE_URL ?? "";
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) throw new Error("Load data only goes into a local, disposable database");
const schools = Number(process.argv[2] ?? 10), students = Number(process.argv[3] ?? 810), sql = postgres(url, { max: 1, onnotice: () => {} });
const t0 = Date.now();
await sql.begin(async (tx) => {
  for (let n = 1; n <= schools; n++) {
    const slug = `load-${n}`, [{ id }] = await tx`insert into schools (name, slug, plan_id, setup_completed_at) select ${`Load School ${n}`}, ${slug}, max(id), now() from subscription_plans returning id`;
    await tx`insert into subscriptions (school_id, plan_id, status, renews_on, amount) select ${id}, plan_id, 'active', current_date + 300, 0 from schools where id = ${id}`;
    await tx`insert into role_permissions (school_id, role, permission, allowed) select ${id}, role, permission, allowed from role_permissions where school_id = 1`;
    await tx`insert into academic_years (school_id, name, starts_on, ends_on, current_term, is_current) values (${id}, 'Load year', current_date - 200, current_date + 160, 'Term 1', true)`;
    await tx`insert into classes (school_id, name, grade_level) select ${id}, 'Grade ' || g, g from generate_series(1, 10) g`;
    await tx`insert into sections (class_id, name, capacity) select c.id, x, 60 from classes c, unnest(array['A','B','C']) x where c.school_id = ${id} order by c.grade_level, x`;
    await tx`insert into subjects (school_id, name, code) select ${id}, 'Subject ' || g, 'S' || g from generate_series(1, 6) g`;
    const person = (role, count) => tx`insert into users (school_id, name, email, password_hash, role, onboarded_at, activated_at)
      select ${id}, ${role} || ' ' || g, ${slug} || '-' || ${role} || g || '@load.invalid', 'none', ${role}::user_role, now(), now() from generate_series(1, ${count}::int) g`;
    await person("school_admin", 1); await person("accountant", 3); await person("teacher", 30); await person("parent", Math.ceil(students / 2));
    await tx`insert into employees (school_id, user_id, employee_no, name, designation, department, joined_on) select ${id}, id, 'L' || id, name, 'Teacher', 'Academics', current_date - 400 from users where school_id = ${id} and role = 'teacher'`;
    await tx`insert into teacher_assignments (school_id, kind, class_id, section_id, employee_id, starts_on)
      select ${id}, 'section_teacher', s.class_id, s.id, e.id, current_date - 190 from (select s.*, row_number() over (order by s.id) r from sections s join classes c on c.id = s.class_id where c.school_id = ${id}) s
      join (select id, row_number() over (order by id) r from employees where school_id = ${id}) e using (r)`;
    await tx`insert into section_subjects (section_id, subject_id, teacher_id) select a.section_id, su.id, a.employee_id from teacher_assignments a, subjects su where a.school_id = ${id} and su.school_id = ${id}`;
    await tx`insert into guardians (school_id, user_id, name, phone) select ${id}, id, name, '0300' || lpad(id::text, 7, '0') from users where school_id = ${id} and role = 'parent'`;
    await tx`insert into students (school_id, admission_no, full_name, gender, section_id, guardian_id, roll_no, joined_on)
      select ${id}, 'L-' || g, 'Load Student ' || g, case when g % 2 = 0 then 'male' else 'female' end, sec.ids[1 + g % 30], gu.ids[1 + g % cardinality(gu.ids)], 1 + g / 30, current_date - 180
      from generate_series(1, ${students}::int) g, (select array_agg(s.id order by s.id) ids from sections s join classes c on c.id = s.class_id where c.school_id = ${id}) sec, (select array_agg(id order by id) ids from guardians where school_id = ${id}) gu`;
    await tx`insert into exams (school_id, name, term, starts_on, ends_on, status) values (${id}, 'Load Examination', 'Term 1', current_date - 30, current_date - 25, 'published')`;
  }
  // The bulk rows skip the per-row history triggers: nobody looks at the history of invented rows, and it would take most of the time.
  await tx`set local session_replication_role = replica`;
  const mine = tx`(select id from schools where slug like 'load-%')`;
  await tx`insert into exam_marks (exam_id, student_id, subject_id, marks, max_marks) select e.id, s.id, su.id, 40 + (s.id * su.id) % 60, 100 from exams e join students s on s.school_id = e.school_id join subjects su on su.school_id = e.school_id where e.school_id in ${mine}`;
  await tx`insert into attendance (school_id, student_id, on_date, status, marked_at) select s.school_id, s.id, d::date, case when (s.id + extract(doy from d)::int) % 17 = 0 then 'absent' when (s.id + extract(doy from d)::int) % 29 = 0 then 'late' else 'present' end, d + interval '3 hours'
    from students s, generate_series(current_date - 70, current_date - 1, interval '1 day') d where s.school_id in ${mine} and extract(dow from d) <> 0`;
  await tx`insert into invoices (school_id, student_id, invoice_no, period, issued_on, due_on, amount, paid, status)
    select s.school_id, s.id, 'LOAD-' || s.id || '-' || m, to_char(date_trunc('month', current_date) - make_interval(months => m), 'FMMonth YYYY'), (date_trunc('month', current_date) - make_interval(months => m))::date, (date_trunc('month', current_date) - make_interval(months => m))::date + 27, 5000,
      case when m > 0 then 5000 else 0 end, case when m > 0 then 'paid' else 'unpaid' end from students s, generate_series(0, 5) m where s.school_id in ${mine}`;
  await tx`insert into invoice_lines (invoice_id, description, amount) select id, 'Tuition fee', 5000 from invoices where school_id in ${mine}`;
  await tx`insert into payments (school_id, student_id, invoice_id, receipt_no, amount, method, received_at) select school_id, student_id, id, 'RCPT-L' || id, 5000, 'cash', issued_on + interval '5 days' from invoices where school_id in ${mine} and status = 'paid'`;
  await tx`insert into cash_book (school_id, entry_date, direction, account, description, amount, ref_type, ref_id) select school_id, (received_at at time zone 'Asia/Karachi')::date, 'in', 'cash', receipt_no, amount, 'payment', id from payments where school_id in ${mine}`;
});
await sql`analyze`;
const [n] = await sql`select (select count(*)::int from schools where slug like 'load-%') as schools, (select count(*)::int from students) as students, (select count(*)::int from invoices) as invoices, (select count(*)::int from payments) as payments, (select count(*)::int from attendance) as attendance, (select count(*)::int from exam_marks) as marks, pg_size_pretty(pg_database_size(current_database())) as size`;
console.log(JSON.stringify({ ...n, seconds: Math.round((Date.now() - t0) / 1000) }));
await sql.end();
