import "server-only";
import { sql } from "../db";

export type StudentRow = {
  id: number; admission_no: string; full_name: string; roll_no: number | null; status: string; gender: string;
  section_id: number | null; class_label: string; guardian_name: string | null; guardian_phone: string | null;
};

export async function listStudents(schoolId: number, opts: { q?: string; sectionId?: number; classId?: number; status?: string; gender?: string; overdue?: boolean; page?: number; pageSize?: number }) {
  const pageSize = opts.pageSize ?? 12;
  const page = Math.max(1, opts.page ?? 1);
  const q = opts.q?.trim();
  const where = sql`
    s.school_id = ${schoolId}
    ${opts.status ? sql`and s.status = ${opts.status}` : sql`and s.status = 'active'`}
    ${opts.sectionId ? sql`and s.section_id = ${opts.sectionId}` : sql``}
    ${opts.classId ? sql`and se.class_id = ${opts.classId}` : sql``}
    ${opts.gender ? sql`and s.gender = ${opts.gender}` : sql``}
    ${opts.overdue ? sql`and exists (select 1 from invoices i where i.student_id = s.id and i.status = 'overdue')` : sql``}
    ${q ? sql`and (s.full_name ilike ${"%" + q + "%"} or s.admission_no ilike ${"%" + q + "%"} or s.learner_id = (select id from learners where uid = ${q.trim()}) or g.name ilike ${"%" + q + "%"} or g.phone ilike ${"%" + q + "%"})` : sql``}`;
  const rows = await sql<(StudentRow & { total: number })[]>`
    select s.id, s.admission_no, s.full_name, s.roll_no, s.status, s.gender, s.section_id,
      coalesce(c.name || se.name, '—') as class_label, g.name as guardian_name, g.phone as guardian_phone,
      count(*) over ()::int as total
    from students s
    left join sections se on se.id = s.section_id
    left join classes c on c.id = se.class_id
    left join guardians g on g.id = s.guardian_id
    where ${where}
    order by c.grade_level nulls last, se.name, s.roll_no nulls last, s.full_name
    limit ${pageSize} offset ${(page - 1) * pageSize}`;
  return { rows, total: rows[0]?.total ?? 0, page, pageSize };
}

export async function getStudentSummary(schoolId: number) {
  const [r] = await sql<{ active: number; sections: number; absent_today: number; overdue: number }[]>`
    select
      (select count(*) from students where school_id = ${schoolId} and status = 'active')::int as active,
      (select count(*) from sections se join classes c on c.id = se.class_id where c.school_id = ${schoolId})::int as sections,
      (select count(*) from attendance where school_id = ${schoolId} and on_date = current_date and status = 'absent')::int as absent_today,
      (select count(distinct student_id) from invoices where school_id = ${schoolId} and status = 'overdue')::int as overdue`;
  return r;
}

export type StudentDetail = {
  id: number; admission_no: string; full_name: string; roll_no: number | null; status: string; gender: string; archived_at: string | null; archive_reason: string; retention_hold: boolean; retention_applied_at: string | null;
  date_of_birth: Date | null; blood_group: string; address: string; joined_on: Date; biometric_id: string | null;
  section_id: number | null; class_id: number | null; class_label: string; class_teacher: string | null;
  guardian_id: number | null; guardian_name: string | null; guardian_relationship: string | null; guardian_phone: string | null;
  guardian_email: string | null; guardian_cnic: string | null; guardian_occupation: string | null;
};

export async function getStudent(schoolId: number, id: number) {
  const [s] = await sql<StudentDetail[]>`
    select s.id, s.admission_no, s.full_name, s.roll_no, s.status, s.gender, s.date_of_birth, s.blood_group, s.address, s.joined_on, s.biometric_id,
      s.section_id, se.class_id, coalesce(c.name || se.name, '—') as class_label, ct.name as class_teacher,
      g.id as guardian_id, g.name as guardian_name, g.relationship as guardian_relationship, g.phone as guardian_phone,
      g.email as guardian_email, g.cnic as guardian_cnic, g.occupation as guardian_occupation, s.archived_at::text, s.archive_reason, s.retention_hold, s.retention_applied_at::text
    from students s
    left join sections se on se.id = s.section_id
    left join classes c on c.id = se.class_id
    left join employees ct on ct.id = se.class_teacher_id
    left join guardians g on g.id = s.guardian_id
    where s.school_id = ${schoolId} and s.id = ${id}`;
  return s ?? null;
}

export async function getStudentAttendance(studentId: number, days = 30) {
  const [r] = await sql<{ present: number; absent: number; late: number; leave: number; total: number; today: string | null; today_at: Date | null }[]>`
    select
      count(*) filter (where status = 'present')::int as present,
      count(*) filter (where status = 'absent')::int as absent,
      count(*) filter (where status = 'late')::int as late,
      count(*) filter (where status = 'leave')::int as leave,
      count(*)::int as total,
      (select status from attendance where student_id = ${studentId} and on_date = current_date) as today,
      (select marked_at from attendance where student_id = ${studentId} and on_date = current_date) as today_at
    from attendance where student_id = ${studentId} and on_date > current_date - ${days}::int`;
  return { ...r, pct: r.total ? ((r.present + r.late) / r.total) * 100 : 0 };
}

export async function getStudentFees(studentId: number) {
  const invoices = await sql<{ id: number; invoice_no: string; period: string; issued_on: Date; due_on: Date; amount: number; discount: number; fine: number; paid: number; status: string }[]>`
    select id, invoice_no, period, issued_on, due_on, amount, discount, fine, paid, status
    from invoices where student_id = ${studentId} and status <> 'void' order by issued_on desc`;
  const balance = invoices.reduce((s, i) => s + (i.amount - i.discount + i.fine - i.paid), 0);
  const current = invoices[0] ?? null;
  const nextDue = invoices.filter((i) => i.amount - i.discount + i.fine - i.paid > 0).sort((a, b) => +a.due_on - +b.due_on)[0] ?? null;
  return { invoices, balance, current, nextDue };
}

export async function getStudentPayments(studentId: number, limit = 10) {
  return sql<{ id: number; receipt_no: string; amount: number; method: string; received_at: Date; status: string; invoice_no: string | null; period: string | null; gateway: string | null; reference: string }[]>`
    select p.id, p.receipt_no, p.amount, p.method, p.received_at, p.status, i.invoice_no, i.period, p.gateway, p.reference
    from payments p left join invoices i on i.id = p.invoice_id
    where p.student_id = ${studentId} order by p.received_at desc limit ${limit}`;
}

export async function getStudentSubjectAverages(studentId: number) {
  return sql<{ subject: string; subject_id: number; pct: number }[]>`
    select sub.name as subject, sub.id as subject_id, round(avg(m.marks * 100.0 / m.max_marks), 1)::float as pct
    from exam_marks m join subjects sub on sub.id = m.subject_id
    join exams e on e.id = m.exam_id
    where m.student_id = ${studentId} and m.marks is not null and e.status in ('published','marking')
    group by sub.id, sub.name order by sub.name`;
}

export type Activity = { at: Date; kind: string; text: string };

export async function getStudentActivity(studentId: number, limit = 6) {
  return sql<Activity[]>`
    (select received_at as at, 'payment' as kind, 'Fee payment recorded · PKR ' || to_char(amount, 'FM999,999,999') as text from payments where student_id = ${studentId})
    union all
    (select marked_at, 'attendance', initcap(status) || ' · ' || to_char(on_date, 'DD Mon') from attendance where student_id = ${studentId} and on_date > current_date - 7)
    union all
    (select hs.submitted_at, 'homework', 'Homework submitted · ' || sub.name from homework_submissions hs join homework h on h.id = hs.homework_id join subjects sub on sub.id = h.subject_id where hs.student_id = ${studentId})
    union all
    (select issued_at, 'document', 'Document issued · ' || title from documents where student_id = ${studentId})
    order by at desc limit ${limit}`;
}

export async function getSiblings(guardianId: number, excludeId: number) {
  return sql<{ id: number; full_name: string; class_label: string; balance: number }[]>`
    select s.id, s.full_name, coalesce(c.name || se.name, '—') as class_label,
      coalesce((select sum(amount - discount + fine - paid) from invoices i where i.student_id = s.id and i.status in ('unpaid','partial','overdue')), 0) as balance
    from students s left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id
    where s.guardian_id = ${guardianId} and s.id <> ${excludeId} order by s.id`;
}

export async function listSectionsWithClass(schoolId: number) {
  return sql<{ id: number; label: string; class_id: number; grade_level: number; name: string }[]>`
    select se.id, c.name || se.name as label, c.id as class_id, c.grade_level, se.name
    from sections se join classes c on c.id = se.class_id where c.school_id = ${schoolId}
    order by c.grade_level, se.name`;
}

export async function listClasses(schoolId: number) {
  return sql<{ id: number; name: string; grade_level: number }[]>`select id, name, grade_level from classes where school_id = ${schoolId} order by grade_level`;
}
