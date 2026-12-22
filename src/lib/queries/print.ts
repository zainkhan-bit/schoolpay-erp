import { sql } from "../db";
import { todayISO } from "../format";
import { sectionOn } from "../school-filters";
import { possibleSections } from "./teacher";
import type { SessionUser } from "../auth";

/** Every bulk print loads a whole class (or school) in a fixed number of queries, never one query per student. */

export type SchoolHead = { name: string; address: string; phone: string; email: string; logo: string | null; color: string | null };

export async function schoolHead(schoolId: number): Promise<SchoolHead> {
  const [s] = await sql<{ name: string; address: string; phone: string; email: string; branding: { displayName?: string; logo?: string; primaryColor?: string } | null }[]>`
    select s.name, s.address, s.phone, s.email, (select value from school_settings where school_id = s.id and key = 'branding') as branding
    from schools s where s.id = ${schoolId}`;
  return { name: s?.branding?.displayName || s?.name || "School", address: s?.address ?? "", phone: s?.phone ?? "", email: s?.email ?? "", logo: s?.branding?.logo ?? null, color: s?.branding?.primaryColor ?? null };
}

export type PrintSection = { id: number; class_id: number; label: string; students: number };

/** Sections a user may print for: admins and accountants see all; teachers see the sections they teach. */
export async function printableSections(user: SessionUser & { schoolId: number }) {
  return sql<PrintSection[]>`
    select se.id, c.id as class_id, c.name || ' ' || se.name as label,
      (select count(*) from students s where s.section_id = se.id and s.status = 'active')::int as students
    from sections se join classes c on c.id = se.class_id
    where c.school_id = ${user.schoolId}
      ${user.role === "teacher" ? sql`and case when se.id in ${possibleSections(sql`select id from employees where user_id = ${user.id}`, todayISO())} then exists (select 1 from employees e where e.user_id = ${user.id} and acts_for_section(e.id, se.id, ${todayISO()})) else false end` : sql``}
    order by c.grade_level nulls last, c.name, se.name`;
}

// ── Fee vouchers ───────────────────────────────────────────────────────
export type Voucher = {
  id: number; invoice_no: string; period: string; issued_on: string; due_on: string; amount: number; discount: number; fine: number; paid: number; status: string;
  student: string; admission_no: string; roll_no: number | null; class_label: string; guardian: string | null; guardian_phone: string | null;
  lines: { d: string; a: number }[];
};

export async function voucherPeriods(schoolId: number) {
  return sql<{ period: string; n: number }[]>`
    select period, count(*)::int as n from invoices where school_id = ${schoolId} and status <> 'void' group by period order by max(due_on) desc limit 24`;
}

export async function countVouchers(schoolId: number, f: { period: string; sectionId?: number; open: boolean }) {
  const [{ n }] = await sql<{ n: number }[]>`
    select count(*)::int as n from invoices i join students s on s.id = i.student_id
    where i.school_id = ${schoolId} and i.period = ${f.period} and i.status <> 'void'
      ${f.open ? sql`and i.status in ('unpaid','partial','overdue')` : sql``} ${f.sectionId ? sql`and s.section_id = ${f.sectionId}` : sql``}`;
  return n;
}

export async function loadVouchers(schoolId: number, f: { period: string; sectionId?: number; open: boolean }, offset: number, limit: number) {
  return sql<Voucher[]>`
    select i.id, i.invoice_no, i.period, i.issued_on::text, i.due_on::text, i.amount::float, i.discount::float, i.fine::float, i.paid::float, i.status,
      s.full_name as student, s.admission_no, s.roll_no, coalesce(c.name || ' ' || se.name, '—') as class_label, g.name as guardian, g.phone as guardian_phone,
      coalesce((select json_agg(json_build_object('d', l.description, 'a', l.amount::float) order by l.id) from invoice_lines l where l.invoice_id = i.id), '[]') as lines
    from invoices i join students s on s.id = i.student_id left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id
    left join guardians g on g.id = s.guardian_id
    where i.school_id = ${schoolId} and i.period = ${f.period} and i.status <> 'void'
      ${f.open ? sql`and i.status in ('unpaid','partial','overdue')` : sql``} ${f.sectionId ? sql`and s.section_id = ${f.sectionId}` : sql``}
    order by c.grade_level nulls last, c.name, se.name, s.roll_no nulls last, s.full_name
    offset ${offset} limit ${limit}`;
}

// ── Exams ──────────────────────────────────────────────────────────────
export type ExamLite = { id: number; name: string; term: string; status: string; starts_on: string | null; ends_on: string | null };

export async function examsFor(schoolId: number) {
  return sql<ExamLite[]>`select id, name, term, status, starts_on::text, ends_on::text from exams where school_id = ${schoolId} order by starts_on desc nulls last, id desc`;
}

export type CardStudent = { id: number; full_name: string; admission_no: string; roll_no: number | null; guardian: string | null; days: number; present: number };
export type CardMark = { student_id: number; subject_id: number; marks: number | null; max_marks: number };
export type CardSubjectStat = { subject_id: number; subject: string; avg: number | null; high: number | null };

/** Everything for a section's report cards and result sheet in four queries. */
export async function sectionResults(examId: number, sectionId: number) {
  const [students, marks, subjects, [meta]] = await Promise.all([
    sql<CardStudent[]>`
      select s.id, s.full_name, s.admission_no, r.roll_no, g.name as guardian,
        count(a.id)::int as days, count(a.id) filter (where a.status in ('present','late'))::int as present
      from exam_roster r join students s on s.id = r.student_id left join guardians g on g.id = s.guardian_id
      left join exams e on e.id = ${examId}
      left join attendance a on a.student_id = s.id and a.on_date <= coalesce(e.ends_on, current_date) and a.on_date > coalesce(e.ends_on, current_date) - 90
      where r.exam_id = ${examId} and r.section_id = ${sectionId} and r.on_roll
      group by s.id, r.roll_no, g.name order by r.roll_no nulls last, s.full_name`,
    sql<CardMark[]>`
      select m.student_id, m.subject_id, m.marks::float, m.max_marks::float from exam_marks m join exam_roster s on s.exam_id = m.exam_id and s.student_id = m.student_id
      where m.exam_id = ${examId} and s.section_id = ${sectionId} and s.on_roll`,
    sql<CardSubjectStat[]>`
      select su.id as subject_id, su.name as subject, round(avg(m.marks), 1)::float as avg, max(m.marks)::float as high
      from exam_marks m join exam_roster s on s.exam_id = m.exam_id and s.student_id = m.student_id join subjects su on su.id = m.subject_id
      where m.exam_id = ${examId} and s.section_id = ${sectionId} and s.on_roll group by su.id order by su.name`,
    sql<{ label: string; teacher: string | null }[]>`
      select c.name || ' ' || se.name as label, e.name as teacher from sections se join classes c on c.id = se.class_id
      left join employees e on e.id = coalesce(standing_teacher_on(se.id, (select ends_on from exams where id = ${examId})), standing_teacher_on(se.id, ${todayISO()})) where se.id = ${sectionId}`,
  ]);
  return { students, marks, subjects, label: meta?.label ?? "", teacher: meta?.teacher ?? null };
}

// ── Sheets ─────────────────────────────────────────────────────────────
export type ListStudent = { id: number; roll_no: number | null; full_name: string; admission_no: string; gender: string; date_of_birth: string | null; guardian: string | null; phone: string | null };

/** The class list today or, for a month, everyone who was in the section on any day of it. */
export async function classList(sectionId: number, month?: string) {
  const first = month && `${month}-01`;
  return sql<ListStudent[]>`
    select s.id, s.roll_no, s.full_name, s.admission_no, s.gender, s.date_of_birth::text, g.name as guardian, g.phone
    from students s left join guardians g on g.id = s.guardian_id where s.status = 'active' and ${first ? sql`exists (
      select 1 from generate_series(${first}::date, least((${first}::date + interval '1 month - 1 day')::date, greatest(current_date, ${first}::date)), interval '1 day') d where ${sectionOn(sql`s.id`, sql`d::date`, sql`s.section_id`)} = ${sectionId})
      and (s.section_id = ${sectionId} or s.id in (select x.student_id from enrollment_sections x where x.section_id = ${sectionId}))` : sql`s.section_id = ${sectionId}`}
    order by s.roll_no nulls last, s.full_name`;
}

export async function attendanceMonth(sectionId: number, month: string) {
  return sql<{ student_id: number; day: number; status: string }[]>`
    select a.student_id, extract(day from a.on_date)::int as day, a.status from attendance a join students s on s.id = a.student_id
    where s.status = 'active' and ${sectionOn(sql`s.id`, sql`a.on_date`, sql`s.section_id`)} = ${sectionId}
      and (s.section_id = ${sectionId} or s.id in (select x.student_id from enrollment_sections x where x.section_id = ${sectionId})) and a.on_date >= ${month + "-01"}::date and a.on_date < (${month + "-01"}::date + interval '1 month')`;
}

export type DateSheetRow = { class_id: number; class_name: string; subject: string; on_date: string; starts_at: string; duration_min: number; room: string };

export async function dateSheet(examId: number, classIds: number[]): Promise<DateSheetRow[]> {
  if (!classIds.length) return [];
  return sql<DateSheetRow[]>`
    select es.class_id, c.name as class_name, su.name as subject, es.on_date::text, to_char(es.starts_at, 'HH24:MI') as starts_at, es.duration_min, es.room
    from exam_schedule es join classes c on c.id = es.class_id join subjects su on su.id = es.subject_id
    where es.exam_id = ${examId} and es.class_id in ${sql(classIds)} order by c.grade_level nulls last, c.name, es.on_date, es.starts_at`;
}
