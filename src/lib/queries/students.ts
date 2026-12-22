import "server-only";
import { sql } from "../db";
import { todayISO } from "../format";
import { dateIn, idParam, oneOf, param, readRange, type RangeFilter, type SearchParams } from "../school-filters";

export const STUDENT_STATUSES = [["active", "Active"], ["inactive", "Inactive"], ["transferred", "Transferred"], ["graduated", "Graduated"]] as const;
/** Statuses an enrollment in one academic year can have. */
export const ENROLLMENT_STATUSES = [["active", "Active"], ["upcoming", "Starts later"], ["completed", "Completed"], ["inactive", "Inactive"], ["transferred", "Transferred"], ["graduated", "Graduated"]] as const;
export const STUDENT_DATES = [["admission", "Admission date"], ["enrollment", "Enrollment date"]] as const;

export type StudentRow = {
  id: number; admission_no: string; full_name: string; roll_no: number | null; status: string; gender: string;
  section_id: number | null; class_label: string; guardian_name: string | null; guardian_phone: string | null; admitted_on: string; enrolled_on: string | null;
};
export type StudentFilter = {
  q?: string; sectionId?: number; classId?: number; gender?: string; overdue?: boolean;
  /** A status, "all", or undefined for the default: active students, or everyone enrolled when a year is chosen. */
  status?: string;
  basis: (typeof STUDENT_DATES)[number][0]; range: RangeFilter; campusId?: number;
};

/** Reads the directory filters from the URL. Unknown classes, sections and statuses are ignored. */
export async function readStudentFilter(schoolId: number, sp: SearchParams, scope: { campusId?: number } = {}) {
  const [read, classes, sections] = await Promise.all([readRange(schoolId, sp), listClasses(schoolId), listSectionsWithClass(schoolId)]);
  const classId = classes.find((c) => c.id === idParam(sp, "class"))?.id;
  const sectionId = sections.find((s) => s.id === idParam(sp, "section") && (!classId || s.class_id === classId))?.id;
  const filter: StudentFilter = {
    q: param(sp, "q")?.slice(0, 80), classId, sectionId, gender: oneOf(sp, "gender", ["female", "male"]), overdue: param(sp, "fees") === "overdue",
    status: oneOf(sp, "status", ["all", ...(read.year ? ENROLLMENT_STATUSES : STUDENT_STATUSES).map(([k]) => k)]),
    basis: oneOf(sp, "basis", ["admission", "enrollment"]) ?? "admission", campusId: scope.campusId,
    // the year picks the enrollment and the range is a separate condition, so "admitted last year, in this year's classes" works
    range: { ...read, from: read.range.from, to: read.range.to, none: Boolean(read.range.error), error: read.range.error },
  };
  return { filter, classes, sections };
}

/** Students matching a filter. With an academic year, class, roll number and status come from that year's enrollment. */
function matching(schoolId: number, f: StudentFilter) {
  const year = f.range.year;
  const like = `%${(f.q ?? "").replace(/[\\%_]/g, "\\$&")}%`;
  const status = year ? sql`en.status` : sql`s.status`;
  const enrolledIn = sql`(select x.started_on from student_enrollments x where x.student_id = s.id and x.section_id = s.section_id and x.status not in ('upcoming','cancelled') order by x.started_on desc nulls last limit 1)`;
  return sql`
    select s.id, s.admission_no, s.full_name, ${year ? sql`en.roll_no` : sql`s.roll_no`} as roll_no, ${status} as status, s.gender, se.id as section_id,
      coalesce(c.name || se.name, '—') as class_label, g.name as guardian_name, g.phone as guardian_phone, g.email as guardian_email, s.date_of_birth,
      s.joined_on as admitted_on, ${year ? sql`en.started_on` : enrolledIn} as enrolled_on, c.grade_level, se.name as section_name
    from students s
    ${year ? sql`join student_enrollments en on en.student_id = s.id and en.academic_year_id = ${year.id} and en.status <> 'cancelled'` : sql``}
    left join sections se on se.id = ${year ? sql`en.section_id` : sql`s.section_id`}
    left join classes c on c.id = se.class_id
    left join guardians g on g.id = s.guardian_id
    where s.school_id = ${schoolId}
      ${f.status === "all" || (!f.status && year) ? sql`` : sql`and ${status} = ${f.status ?? "active"}`}
      ${f.campusId ? sql`and s.campus_id = ${f.campusId}` : sql``}
      ${f.sectionId ? sql`and se.id = ${f.sectionId}` : sql``}
      ${f.classId ? sql`and c.id = ${f.classId}` : sql``}
      ${f.gender ? sql`and s.gender = ${f.gender}` : sql``}
      ${f.overdue ? sql`and exists (select 1 from invoices i where i.student_id = s.id and i.status in ('unpaid','partial','overdue') and i.due_on < ${f.range.today}::date and i.amount - i.discount + i.fine > i.paid)` : sql``}
      ${dateIn(f.basis === "admission" ? sql`s.joined_on` : year ? sql`en.started_on` : enrolledIn, f.range)}
      ${f.q ? sql`and (s.full_name ilike ${like} or s.admission_no ilike ${like} or s.learner_id = (select id from learners where uid = ${f.q}) or g.name ilike ${like} or g.phone ilike ${like})` : sql``}`;
}

export async function listStudents(schoolId: number, f: StudentFilter, opts: { page?: number; pageSize?: number } = {}) {
  const pageSize = opts.pageSize ?? 12;
  const [{ total }] = await sql<{ total: number }[]>`select count(*)::int as total from (${matching(schoolId, f)}) m`;
  const page = Math.min(Math.max(1, opts.page ?? 1), Math.max(1, Math.ceil(total / pageSize)));
  const rows = await sql<StudentRow[]>`
    select id, admission_no, full_name, roll_no, status, gender, section_id, class_label, guardian_name, guardian_phone, admitted_on::text, enrolled_on::text
    from (${matching(schoolId, f)}) m order by grade_level nulls last, section_name, roll_no nulls last, full_name, id
    limit ${pageSize} offset ${(page - 1) * pageSize}`;
  return { rows, total, page, pageSize };
}

export type StudentExportRow = StudentRow & { date_of_birth: string | null; guardian_email: string | null };
/** Every student matching the filter, for the CSV. */
export const exportStudents = (schoolId: number, f: StudentFilter) => sql<StudentExportRow[]>`
  select id, admission_no, full_name, gender, date_of_birth::text, class_label, roll_no, status, section_id, guardian_name, guardian_phone, guardian_email, admitted_on::text, enrolled_on::text
  from (${matching(schoolId, f)}) m order by grade_level nulls last, section_name, roll_no nulls last, full_name, id`;

/** First day classes were recorded per academic year; earlier years have no class history. */
export async function enrollmentTrackingStart(schoolId: number) {
  const [r] = await sql<{ day: string | null }[]>`select min(started_on)::text as day from student_enrollments where school_id = ${schoolId}`;
  return r?.day ?? null;
}

export async function getStudentSummary(schoolId: number, today: string) {
  const [r] = await sql<{ active: number; sections: number; absent_today: number; overdue: number }[]>`
    select
      (select count(*) from students where school_id = ${schoolId} and status = 'active')::int as active,
      (select count(*) from sections se join classes c on c.id = se.class_id where c.school_id = ${schoolId})::int as sections,
      (select count(*) from attendance where school_id = ${schoolId} and on_date = ${today}::date and status = 'absent')::int as absent_today,
      (select count(distinct i.student_id) from invoices i join students s on s.id = i.student_id and s.status = 'active' where i.school_id = ${schoolId}
        and i.status in ('unpaid','partial','overdue') and i.due_on < ${today}::date and i.amount - i.discount + i.fine > i.paid)::int as overdue`;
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
    left join employees ct on ct.id = standing_teacher_on(se.id, ${todayISO()})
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
