import "server-only";
import type { TransactionSql } from "postgres";
import { sql } from "./db";
import type { GradeBand } from "./grading";
import { decide, passMark, type Decision, type Hold, type Mark, type SubjectRule } from "./promotion-core";

type Db = TransactionSql | typeof sql;
export type PassSource = "year_policy" | "grading_scale";
/** The rule results are judged by. `percent` is null when the school set none (`setup`) or a published exam kept no record of it (`original`). */
export type PassPolicy = { percent: number | null; source: PassSource | null; subjectRule: SubjectRule; missing?: "setup" | "original" };
export const SOURCE_LABEL: Record<PassSource, string> = { year_policy: "set for the academic year", grading_scale: "from the school’s grading scale" };

/** Identifies a policy: used to notice that it changed between the preview and publication. */
export const policyKey = (p: PassPolicy) => `${p.percent}/${p.subjectRule}`;
export const SUBJECT_RULE_LABEL: Record<SubjectRule, string> = {
  review: "Below it in a subject: staff decide", fail: "Below it in a subject: not passed", ignore: "Only the overall percentage counts",
};

export async function getSubjectRule(schoolId: number, q: Db = sql): Promise<SubjectRule> {
  const [r] = await q<{ rule: string }[]>`select value->>'subjectRule' as rule from school_settings where school_id = ${schoolId} and key = 'promotion'`;
  return r?.rule === "fail" || r?.rule === "ignore" ? r.rule : "review";
}

/** The policy in force today for a year: the percentage set for it, else the lowest passing band of the school's own grading scale. */
export async function currentPolicy(schoolId: number, yearId: number | null, q: Db = sql): Promise<PassPolicy> {
  const [[row], subjectRule] = await Promise.all([
    q<{ percent: number | null; scale: GradeBand[] | null }[]>`
      select (select percent from passing_policies where school_id = ${schoolId} and academic_year_id = ${yearId}) as percent,
        (select value from school_settings where school_id = ${schoolId} and key = 'grading_scale') as scale`,
    getSubjectRule(schoolId, q),
  ]);
  if (row.percent !== null) return { percent: row.percent, source: "year_policy", subjectRule };
  const percent = row.scale ? passMark(row.scale) : null;
  return percent === null ? { percent, source: null, subjectRule, missing: "setup" } : { percent, source: "grading_scale", subjectRule };
}

type PolicyExam = { status: string; year_id: number | null; pass_percent: number | null; pass_source: PassSource | null; pass_subject_rule: SubjectRule | null };
/** Published without a record of its threshold. Its results are never judged by today's setting. */
export const lacksThreshold = (e: { status: string; pass_percent: number | null }) => e.status === "published" && e.pass_percent === null;
/** A published exam keeps the policy it was published with, even when that is unknown; any other exam uses the one in force. */
export async function examPolicy(schoolId: number, exam: PolicyExam, q: Db = sql): Promise<PassPolicy> {
  if (exam.status === "published") return { percent: exam.pass_percent, source: exam.pass_source, subjectRule: exam.pass_subject_rule ?? "review", ...(exam.pass_percent === null && { missing: "original" as const }) };
  return currentPolicy(schoolId, exam.year_id, q);
}

export type StudentResult = { marks: Mark[]; hold: Hold | null; expected: string[]; decision: Decision };

/** Results of some of an exam's students. The preview, publication and promotion all go through here. */
export async function judgeResults(q: Db, o: { examId: number; studentIds: number[]; scale: GradeBand[]; policy: PassPolicy }) {
  const ids = o.studentIds;
  // the section each student sat the exam in, which decides the subjects they are expected to have
  const roster = await q<{ student_id: number; section_id: number | null }[]>`select student_id, section_id from exam_roster where exam_id = ${o.examId} and student_id = any(${ids}::int[])`;
  const sections = [...new Set(roster.map((r) => r.section_id).filter((id) => id !== null))];
  const sectionOf = new Map(roster.map((r) => [r.student_id, r.section_id]));
  const [marks, expected, holds] = await Promise.all([
    q<{ student_id: number; subject: string; marks: number | null; max: number }[]>`
      select m.student_id, su.name as subject, m.marks, m.max_marks as max from exam_marks m join subjects su on su.id = m.subject_id where m.exam_id = ${o.examId} and m.student_id = any(${ids}::int[])`,
    q<{ section_id: number; subject: string }[]>`
      select distinct r.section_id, su.name as subject from exam_marks m join exam_roster r on r.exam_id = m.exam_id and r.student_id = m.student_id
      join subjects su on su.id = m.subject_id where m.exam_id = ${o.examId} and r.exam_id = ${o.examId} and r.section_id = any(${sections}::int[])`,
    q<(Hold & { student_id: number })[]>`select student_id, kind, reason from result_holds where exam_id = ${o.examId} and released_at is null and student_id = any(${ids}::int[])`,
  ]);
  const byStudent = new Map<number, Mark[]>(), bySection = new Map<number, string[]>();
  for (const m of marks) byStudent.set(m.student_id, [...(byStudent.get(m.student_id) ?? []), { subject: m.subject, marks: m.marks, max: m.max }]);
  for (const e of expected) bySection.set(e.section_id, [...(bySection.get(e.section_id) ?? []), e.subject]);
  const holdOf = new Map(holds.map((h) => [h.student_id, { kind: h.kind, reason: h.reason }]));
  return new Map<number, StudentResult>(ids.map((id) => {
    const own = byStudent.get(id) ?? [], hold = holdOf.get(id) ?? null, subjects = bySection.get(sectionOf.get(id) ?? 0) ?? [];
    return [id, { marks: own, hold, expected: subjects, decision: decide({ marks: own, expected: subjects, hold, scale: o.scale, pass: o.policy.percent, unrecorded: o.policy.missing === "original", subjectRule: o.policy.subjectRule }) }];
  }));
}

export type ResultPreview = { pass: number; fail: number; review: number; pending: number; total: number };
/** How many students would pass, fail or wait if the exam were published now. */
export async function previewExam(schoolId: number, exam: PolicyExam & { id: number }, scale: GradeBand[], policy: PassPolicy): Promise<ResultPreview> {
  const students = await sql<{ id: number }[]>`
    select r.student_id as id from exam_roster r join students s on s.id = r.student_id where r.exam_id = ${exam.id} and r.school_id = ${schoolId} and r.on_roll and s.status = 'active' and r.section_id is not null`;
  const out: ResultPreview = { pass: 0, fail: 0, review: 0, pending: 0, total: students.length };
  for (const r of (await judgeResults(sql, { examId: exam.id, studentIds: students.map((s) => s.id), scale, policy })).values()) if (r.decision.outcome !== "left") out[r.decision.outcome]++;
  return out;
}

export type YearPolicy = { year_id: number; year: string; is_current: boolean; percent: number | null; set_by: string | null; set_at: string | null };
export const listPolicies = (schoolId: number) => sql<YearPolicy[]>`
  select y.id as year_id, y.name as year, y.is_current, p.percent, u.name as set_by, p.set_at::text from academic_years y
  left join passing_policies p on p.academic_year_id = y.id left join users u on u.id = p.set_by where y.school_id = ${schoolId} order by y.starts_on desc`;
export const policyChanges = (schoolId: number) => sql<{ id: number; year: string; old_percent: number | null; new_percent: number; by: string | null; changed_at: string }[]>`
  select c.id, y.name as year, c.old_percent, c.new_percent, u.name as by, c.changed_at::text from passing_policy_changes c join academic_years y on y.id = c.academic_year_id
  left join users u on u.id = c.changed_by where c.school_id = ${schoolId} order by c.id desc limit 30`;
