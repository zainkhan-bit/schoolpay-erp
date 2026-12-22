import "server-only";
import { sql } from "../db";
import { STATE_LABEL, type CaseState } from "../promotion-core";
import { idParam, listAcademicYears, oneOf, param, type SearchParams } from "../school-filters";
import { listClasses, listSectionsWithClass } from "./students";

export const CASE_VIEWS = [["attention", "Needs attention"], ["flagged", "Result changed"], ...Object.entries(STATE_LABEL)] as [CaseState | "attention" | "flagged", string][];

export type CaseListRow = {
  id: number; student_id: number; student: string; admission_no: string; from_label: string | null; state: CaseState; reason: string; reason_code: string; percent: number | null; grade: string | null;
  to_label: string | null; to_year: string | null; to_status: string | null; forced: boolean; flag: string | null; flag_reason: string; decided_by: string | null; decided_at: string | null;
};

export async function readCaseFilter(schoolId: number, sp: SearchParams) {
  const [years, classes, sections, [published]] = await Promise.all([
    listAcademicYears(schoolId), listClasses(schoolId), listSectionsWithClass(schoolId),
    sql<{ id: number }[]>`select academic_year_id as id from exams where school_id = ${schoolId} and is_final and status = 'published' and academic_year_id is not null order by published_at desc limit 1`,
  ]);
  const year = years.find((y) => y.id === idParam(sp, "year")) ?? years.find((y) => y.id === published?.id) ?? years.find((y) => y.is_current) ?? years[0];
  const classId = classes.find((c) => c.id === idParam(sp, "class"))?.id;
  return {
    years, year, classes, sections,
    filter: { q: param(sp, "q")?.slice(0, 80), view: oneOf(sp, "view", CASE_VIEWS.map(([k]) => k)), classId, sectionId: sections.find((s) => s.id === idParam(sp, "section") && (!classId || s.class_id === classId))?.id },
  };
}
type CaseFilter = Awaited<ReturnType<typeof readCaseFilter>>["filter"];

export async function listCases(schoolId: number, yearId: number, f: CaseFilter, opts: { page: number; pageSize?: number }) {
  const pageSize = opts.pageSize ?? 40;
  const like = `%${(f.q ?? "").replace(/[\\%_]/g, "\\$&")}%`;
  const found = sql`
    from promotion_cases p join students s on s.id = p.student_id
    left join sections fs on fs.id = p.from_section_id left join classes fc on fc.id = fs.class_id
    left join sections ts on ts.id = p.to_section_id left join classes tc on tc.id = ts.class_id
    left join academic_years y on y.id = p.to_year_id left join student_enrollments e on e.id = p.to_enrollment_id left join users u on u.id = p.decided_by
    where p.school_id = ${schoolId} and p.from_year_id = ${yearId}
      ${f.view === "attention" ? sql`and (p.flag is not null or p.state in ('failed','review','pending','blocked','final_class'))` : f.view === "flagged" ? sql`and p.flag is not null` : f.view ? sql`and p.state = ${f.view}` : sql``}
      ${f.classId ? sql`and fc.id = ${f.classId}` : sql``} ${f.sectionId ? sql`and fs.id = ${f.sectionId}` : sql``}
      ${f.q ? sql`and (s.full_name ilike ${like} or s.admission_no ilike ${like})` : sql``}`;
  const [{ total }] = await sql<{ total: number }[]>`select count(*)::int as total ${found}`;
  const page = Math.min(Math.max(1, opts.page), Math.max(1, Math.ceil(total / pageSize)));
  const rows = await sql<CaseListRow[]>`
    select p.id, p.student_id, s.full_name as student, s.admission_no, fc.name || fs.name as from_label, p.state, p.reason, p.reason_code, p.percent, p.grade, tc.name || ts.name as to_label,
      y.name as to_year, e.status as to_status, p.forced, p.flag, p.flag_reason, u.name as decided_by, p.decided_at::text
    ${found} order by (p.flag is not null) desc, fc.grade_level, fs.name, s.full_name, p.id limit ${pageSize} offset ${(page - 1) * pageSize}`;
  return { rows, total, page, pageSize };
}

export async function yearSummary(schoolId: number, yearId: number) {
  const [[counts], [exam], [next]] = await Promise.all([
    sql<{ promoted: number; repeating: number; graduated: number; attention: number; flagged: number; excluded: number; waiting: number; unchecked: number }[]>`
      select count(*) filter (where state = 'promoted')::int as promoted, count(*) filter (where state = 'repeating')::int as repeating, count(*) filter (where state = 'graduated')::int as graduated,
        count(*) filter (where flag is not null or state in ('failed','review','pending','blocked','final_class'))::int as attention, count(*) filter (where flag is not null)::int as flagged,
        count(*) filter (where state = 'excluded')::int as excluded, count(*) filter (where state in ('failed','review','pending','blocked','final_class'))::int as waiting,
        (select count(*) from student_enrollments e where e.school_id = ${schoolId} and e.academic_year_id = ${yearId} and e.status not in ('cancelled','upcoming')
          and not exists (select 1 from promotion_cases c where c.student_id = e.student_id and c.from_year_id = ${yearId}))::int as unchecked
      from promotion_cases where school_id = ${schoolId} and from_year_id = ${yearId}`,
    sql<{ id: number; name: string; status: string }[]>`select id, name, status from exams where school_id = ${schoolId} and academic_year_id = ${yearId} and is_final`,
    sql<{ id: number; name: string; starts_on: string; is_current: boolean }[]>`select n.id, n.name, n.starts_on::text, n.is_current from academic_years n join academic_years y on y.id = ${yearId}
      where n.school_id = ${schoolId} and n.starts_on > y.starts_on order by n.starts_on limit 1`,
  ]);
  return { ...counts, exam: exam ?? null, next: next ?? null };
}

export type CaseDetail = CaseListRow & {
  outcome: string; failed_subjects: string[]; from_year: string; from_year_id: number; from_grade: number | null; from_section_id: number | null; to_year_id: number | null; to_section_id: number | null; to_enrollment_id: number | null;
  exam: string | null; exam_id: number | null; exam_status: string | null; overridden_rule: string; decision_reason: string; student_status: string; class_now: string | null; hold: string | null; pass_percent: number | null; pass_source: "year_policy" | "grading_scale" | null;
};
export async function getCase(schoolId: number, id: number) {
  const [c] = await sql<CaseDetail[]>`
    select p.id, p.student_id, s.full_name as student, s.admission_no, s.status as student_status, fc.name || fs.name as from_label, fc.grade_level as from_grade, p.from_section_id, p.state, p.outcome, p.reason, p.reason_code,
      p.percent, p.pass_percent, p.pass_source, p.grade, p.failed_subjects, tc.name || ts.name as to_label, y.name as to_year, p.to_year_id, p.to_section_id, p.to_enrollment_id, e.status as to_status, p.forced, p.overridden_rule, p.decision_reason,
      p.flag, p.flag_reason, u.name as decided_by, p.decided_at::text, fy.name as from_year, p.from_year_id, x.name as exam, x.id as exam_id, x.status as exam_status, nc.name || ns.name as class_now,
      (select h.kind || ': ' || h.reason from result_holds h where h.exam_id = p.exam_id and h.student_id = p.student_id and h.released_at is null) as hold
    from promotion_cases p join students s on s.id = p.student_id join academic_years fy on fy.id = p.from_year_id
    left join sections fs on fs.id = p.from_section_id left join classes fc on fc.id = fs.class_id
    left join sections ts on ts.id = p.to_section_id left join classes tc on tc.id = ts.class_id
    left join sections ns on ns.id = s.section_id left join classes nc on nc.id = ns.class_id
    left join academic_years y on y.id = p.to_year_id left join student_enrollments e on e.id = p.to_enrollment_id left join users u on u.id = p.decided_by left join exams x on x.id = p.exam_id
    where p.id = ${id} and p.school_id = ${schoolId}`;
  if (!c) return null;
  const [marks, history, events, enrollments] = await Promise.all([
    sql<{ subject: string; marks: number | null; max_marks: number; remarks: string }[]>`select su.name as subject, m.marks, m.max_marks, m.remarks from exam_marks m join subjects su on su.id = m.subject_id where m.exam_id = ${c.exam_id} and m.student_id = ${c.student_id} order by su.name`,
    sql<{ id: number; subject: string; old_marks: number | null; new_marks: number | null; old_max: number; new_max: number; by: string | null; changed_at: string }[]>`
      select h.id, su.name as subject, h.old_marks, h.new_marks, h.old_max, h.new_max, u.name as by, h.changed_at::text from exam_mark_history h join subjects su on su.id = h.subject_id left join users u on u.id = h.changed_by
      where h.school_id = ${schoolId} and h.exam_id = ${c.exam_id} and h.student_id = ${c.student_id} order by h.id desc limit 50`,
    sql<{ id: number; event: string; from_state: CaseState | null; to_state: CaseState | null; reason: string; details: Record<string, unknown>; actor: string | null; created_at: string }[]>`
      select e.id, e.event, e.from_state, e.to_state, e.reason, e.details, u.name as actor, e.created_at::text from promotion_events e left join users u on u.id = e.actor_id where e.school_id = ${schoolId} and e.case_id = ${id} order by e.id desc limit 100`,
    studentEnrollments(schoolId, c.student_id),
  ]);
  return { ...c, marks, history, events, enrollments };
}

export type YearRow = { id: number; year: string; label: string | null; roll_no: number | null; status: string; source: string; started_on: string | null; ended_on: string | null; case_id: number | null };
/** Classes a student has been in, one row per academic year, newest first. */
export const studentEnrollments = (schoolId: number, studentId: number) => sql<YearRow[]>`
  select e.id, y.name as year, c.name || se.name as label, e.roll_no, e.status, e.source, e.started_on::text, e.ended_on::text,
    (select p.id from promotion_cases p where p.student_id = e.student_id and p.from_year_id = e.academic_year_id) as case_id
  from student_enrollments e join academic_years y on y.id = e.academic_year_id left join sections se on se.id = e.section_id left join classes c on c.id = se.class_id
  where e.school_id = ${schoolId} and e.student_id = ${studentId} and e.status <> 'cancelled' order by y.starts_on desc`;
