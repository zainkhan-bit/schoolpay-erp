import "server-only";
import { sql } from "../db";
import { DEFAULT_SCALE, type GradeBand } from "../grading";

export type Exam = { id: number; name: string; term: string; starts_on: string; ends_on: string; status: string; published_at: string | null };

export async function listExams(schoolId: number) {
  return sql<Exam[]>`select id, name, term, starts_on::text, ends_on::text, status, published_at::text from exams where school_id = ${schoolId} order by starts_on desc`;
}

export async function getScale(schoolId: number): Promise<GradeBand[]> {
  const [r] = await sql<{ value: GradeBand[] }[]>`select value from school_settings where school_id = ${schoolId} and key = 'grading_scale'`;
  return r?.value ?? DEFAULT_SCALE;
}

export type PrepRow = { class_id: number; class_name: string; grade_level: number; subject_id: number; subject: string; students: number; entered: number; invalid: number; max_marks: number; sections: number };

/** Marks progress for an exam, per grade and subject. */
export async function getResultPreparation(examId: number, schoolId: number) {
  return sql<PrepRow[]>`
    with agg as (
      -- aggregate marks per section and subject first, then roll up to classes (about 3x faster than joining every mark)
      select s.section_id, m.subject_id, count(*) as n, count(m.marks) as entered,
        count(*) filter (where m.marks > m.max_marks or m.marks < 0) as invalid, max(m.max_marks) as mx
      from exam_marks m join students s on s.id = m.student_id where m.exam_id = ${examId} group by 1, 2)
    select c.id as class_id, c.name as class_name, c.grade_level, su.id as subject_id, su.name as subject,
      sum(a.n)::int as students, sum(a.entered)::int as entered, sum(a.invalid)::int as invalid,
      coalesce(max(a.mx), 100) as max_marks, count(*)::int as sections
    from agg a join sections se on se.id = a.section_id join classes c on c.id = se.class_id join subjects su on su.id = a.subject_id
    where c.school_id = ${schoolId}
    group by c.id, su.id order by c.grade_level, su.name`;
}

export type SheetRow = { mark_id: number | null; student_id: number; roll_no: number | null; full_name: string; admission_no: string; marks: number | null; max_marks: number; remarks: string };

/** Mark sheet for one section and subject; students without a row yet are included. */
export async function getMarkSheet(examId: number, sectionId: number, subjectId: number) {
  return sql<SheetRow[]>`
    select m.id as mark_id, s.id as student_id, s.roll_no, s.full_name, s.admission_no, m.marks, coalesce(m.max_marks, 100) as max_marks, coalesce(m.remarks, '') as remarks
    from students s left join exam_marks m on m.student_id = s.id and m.exam_id = ${examId} and m.subject_id = ${subjectId}
    where s.section_id = ${sectionId} and s.status = 'active' order by s.roll_no nulls last, s.full_name`;
}

export type ResultRow = { student_id: number; full_name: string; admission_no: string; roll_no: number | null; section: string; obtained: number; total: number; subjects: number; missing: number };

export async function getSectionResults(examId: number, sectionId: number) {
  return sql<ResultRow[]>`
    select s.id as student_id, s.full_name, s.admission_no, s.roll_no, c.name || se.name as section,
      coalesce(sum(m.marks), 0) as obtained, coalesce(sum(m.max_marks), 0) as total, count(m.*)::int as subjects, count(*) filter (where m.id is not null and m.marks is null)::int as missing
    from students s join sections se on se.id = s.section_id join classes c on c.id = se.class_id left join exam_marks m on m.student_id = s.id and m.exam_id = ${examId}
    where s.section_id = ${sectionId} and s.status = 'active' group by s.id, c.name, se.name order by s.roll_no nulls last, s.full_name`;
}

export type CardSubject = { subject: string; marks: number | null; max_marks: number; class_avg: number | null; class_high: number | null };

export async function getReportCard(examId: number, studentId: number) {
  const subjects = await sql<CardSubject[]>`
    select su.name as subject, m.marks, m.max_marks,
      (select round(avg(m2.marks), 1) from exam_marks m2 join students s2 on s2.id = m2.student_id where m2.exam_id = m.exam_id and m2.subject_id = m.subject_id and s2.section_id = s.section_id) as class_avg,
      (select max(m2.marks) from exam_marks m2 join students s2 on s2.id = m2.student_id where m2.exam_id = m.exam_id and m2.subject_id = m.subject_id and s2.section_id = s.section_id) as class_high
    from exam_marks m join subjects su on su.id = m.subject_id join students s on s.id = m.student_id
    where m.exam_id = ${examId} and m.student_id = ${studentId} order by su.name`;
  const [att] = await sql<{ days: number; present: number }[]>`
    select count(*)::int as days, count(*) filter (where a.status in ('present','late'))::int as present from attendance a
    join exams e on e.id = ${examId} where a.student_id = ${studentId} and a.on_date <= e.ends_on and a.on_date > e.ends_on - 90`;
  return { subjects, att };
}
