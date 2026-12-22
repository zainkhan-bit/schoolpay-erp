import "server-only";
import { notFound } from "next/navigation";
import type { SessionUser } from "../auth";
import { getChildrenForParent, getStudentForUser } from "../access";
import { sql } from "../db";
import { sectionAtExam } from "./exams";

export type Child = { id: number; full_name: string; class_label: string; section_id: number | null; admission_no: string; roll_no: number | null };

/** Children a family account can see, and the one selected with ?child=. Students always see themselves. */
export async function resolveChild(user: SessionUser, childParam?: string | string[]) {
  if (user.role === "student") {
    const s = await getStudentForUser(user.id);
    if (!s) notFound();
    return { children: [s] as Child[], child: s as Child };
  }
  const children = await getChildrenForParent(user.id);
  if (!children.length) notFound();
  const child = children.find((c) => c.id === Number(childParam)) ?? children[0];
  return { children, child };
}

export async function latestPublishedExam(schoolId: number) {
  const [e] = await sql<{ id: number; name: string; term: string }[]>`select id, name, term from exams where school_id = ${schoolId} and status = 'published' order by starts_on desc limit 1`;
  return e ?? null;
}

/** Subject scores for a published exam, with the previous published exam for trend, class average and rank. */
export async function childResults(studentId: number, schoolId: number) {
  const exams = await sql<{ id: number; name: string }[]>`select id, name from exams where school_id = ${schoolId} and status = 'published'
    and not exists (select 1 from result_holds h where h.exam_id = exams.id and h.student_id = ${studentId} and h.released_at is null) order by starts_on desc limit 2`;
  if (!exams.length) return null;
  const [cur, prev] = exams;
  const { section_id: sectionId } = await sectionAtExam(cur.id, studentId);
  const subjects = await sql<{ subject: string; pct: number | null; prev: number | null; teacher: string | null; remarks: string }[]>`
    select su.name as subject, round(100.0 * m.marks / nullif(m.max_marks, 0), 1)::float as pct,
      (select round(100.0 * p.marks / nullif(p.max_marks, 0), 1)::float from exam_marks p where p.exam_id = ${prev?.id ?? 0} and p.student_id = m.student_id and p.subject_id = m.subject_id) as prev,
      (select e.name from section_subjects ss join employees e on e.id = ss.teacher_id where ss.section_id = ${sectionId ?? 0} and ss.subject_id = m.subject_id) as teacher, m.remarks
    from exam_marks m join subjects su on su.id = m.subject_id where m.exam_id = ${cur.id} and m.student_id = ${studentId} order by su.name`;
  const ranks = await sql<{ student_id: number; avg: number }[]>`
    select m.student_id, avg(100.0 * m.marks / nullif(m.max_marks, 0))::float as avg from exam_marks m join exam_roster s on s.exam_id = m.exam_id and s.student_id = m.student_id
    where m.exam_id = ${cur.id} and s.section_id = ${sectionId ?? 0} and m.marks is not null group by m.student_id order by avg desc`;
  const prevAvg = prev ? (await sql<{ avg: number | null }[]>`select avg(100.0 * marks / nullif(max_marks, 0))::float as avg from exam_marks where exam_id = ${prev.id} and student_id = ${studentId}`)[0].avg : null;
  const scored = subjects.filter((s) => s.pct !== null);
  const avg = scored.length ? scored.reduce((a, s) => a + s.pct!, 0) / scored.length : null;
  const rank = ranks.findIndex((r) => r.student_id === studentId) + 1;
  return { exam: cur, prevExam: prev ?? null, subjects, avg, prevAvg, rank: rank || null, classSize: ranks.length };
}

export async function attendanceTrend(studentId: number, months = 4) {
  return sql<{ label: string; pct: number | null }[]>`
    select to_char(m, 'Mon') as label,
      (select round(100.0 * count(*) filter (where status in ('present','late')) / nullif(count(*), 0), 1)::float from attendance where student_id = ${studentId} and on_date >= m and on_date < m + interval '1 month') as pct
    from generate_series(date_trunc('month', current_date) - make_interval(months => ${months - 1}), date_trunc('month', current_date), interval '1 month') m order by m`;
}

/** Term attendance counts for a child (since the start of the current academic year). */
export async function attendanceSummary(studentId: number) {
  const [a] = await sql<{ present: number; absent: number; late: number; leave: number; total: number; late_prev: number; late_cur: number }[]>`
    select count(*) filter (where status = 'present')::int as present, count(*) filter (where status = 'absent')::int as absent,
      count(*) filter (where status = 'late')::int as late, count(*) filter (where status = 'leave')::int as leave, count(*)::int as total,
      count(*) filter (where status = 'late' and date_trunc('month', on_date) = date_trunc('month', current_date) - interval '1 month')::int as late_prev,
      count(*) filter (where status = 'late' and date_trunc('month', on_date) = date_trunc('month', current_date))::int as late_cur
    from attendance where student_id = ${studentId}
      and on_date >= coalesce((select starts_on from academic_years y join students s on s.school_id = y.school_id where s.id = ${studentId} and y.is_current limit 1), current_date - 365)`;
  const rate = a.total ? (100 * (a.present + a.late)) / a.total : null;
  return { ...a, rate };
}

/** Snapshot row per child: class, average in the latest published exam, attendance and fees due. */
export async function childrenSnapshot(ids: number[]) {
  if (!ids.length) return [];
  return sql<{ id: number; avg: number | null; attendance: number | null; due: number; overdue: number }[]>`
    select s.id,
      (select avg(100.0 * m.marks / nullif(m.max_marks, 0))::float from exam_marks m where m.student_id = s.id
        and m.exam_id = (select id from exams where school_id = s.school_id and status = 'published'
          and not exists (select 1 from result_holds h where h.exam_id = exams.id and h.student_id = s.id and h.released_at is null) order by starts_on desc limit 1)) as avg,
      (select round(100.0 * count(*) filter (where status in ('present','late')) / nullif(count(*), 0), 1)::float from attendance where student_id = s.id and on_date > current_date - 120) as attendance,
      (select coalesce(sum(amount - discount + fine - paid), 0)::float from invoices where student_id = s.id and status in ('unpaid','partial','overdue')) as due,
      (select count(*)::int from invoices where student_id = s.id and status = 'overdue') as overdue
    from students s where s.id in ${sql(ids)} order by s.id`;
}

/** Notices for families, newest first (pinned first). */
export async function familyNotices(schoolId: number, audience: "parents" | "students", limit = 5) {
  return sql<{ id: number; title: string; body: string; pinned: boolean; published_at: string }[]>`
    select id, title, body, pinned, published_at from notices where school_id = ${schoolId} and audience in ('all', ${audience}) and status <> 'draft' and published_at <= now()
    order by pinned desc, published_at desc limit ${limit}`;
}
