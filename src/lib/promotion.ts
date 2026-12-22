import "server-only";
import type { TransactionSql } from "postgres";
import { sql } from "./db";
import { lockPlacements, placementContext } from "./placement";
import { examPolicy, judgeResults, policyKey, type PassPolicy } from "./passing";
import { conflictWithResult, fingerprint, fullReason, nextSection, overridesResult, sameMarks, THRESHOLD_UNAVAILABLE, type CaseState, type Decision, type Outcome, type SectionInfo } from "./promotion-core";
import { getScale } from "./queries/exams";
import { schoolClock } from "./school-filters";

/**
 * Promotion workflow. Every change to a school's cases runs in a transaction holding one lock per school, and the
 * database allows one enrollment per student per year, so repeated or simultaneous runs can't place a student twice.
 */
type Tx = TransactionSql;
const lock = lockPlacements;

export type Year = { id: number; name: string; starts_on: string; ends_on: string; is_current: boolean };
export type FinalExam = { id: number; name: string; status: string };
type PolicyFields = Parameters<typeof examPolicy>[1];

async function yearPair(q: Tx | typeof sql, schoolId: number, fromYearId: number) {
  const years = await q<Year[]>`select id, name, starts_on::text, ends_on::text, is_current from academic_years where school_id = ${schoolId} order by starts_on`;
  const i = years.findIndex((y) => y.id === fromYearId);
  return i < 0 ? null : { from: years[i], to: years[i + 1] ?? null };
}

/**
 * Sections with the places already taken in a year (students in it, or due to start in it). Students only carried over
 * into their old class while they wait for a decision don't count, or a late result could never move anyone up.
 */
export async function sectionsIn(q: Tx | typeof sql, schoolId: number, yearId: number | null) {
  return q<SectionInfo[]>`
    select se.id, se.name, c.id as class_id, c.name as class_name, c.grade_level as grade, se.capacity,
      (select count(*) from student_enrollments e left join student_enrollments p on p.id = e.previous_enrollment_id
        where e.section_id = se.id and e.academic_year_id = ${yearId} and e.status in ('active','upcoming')
          and not (e.source = 'carried_over' and p.section_id is not distinct from e.section_id))::int as taken
    from sections se join classes c on c.id = se.class_id where c.school_id = ${schoolId} order by c.grade_level, c.name, se.name`;
}

type CaseRow = {
  id: number; student_id: number; from_section_id: number | null; outcome: Outcome; state: CaseState; reason_code: string; reason: string; fingerprint: string;
  forced: boolean; flag: "result_changed" | "withdrawn" | null; to_enrollment_id: number | null; to_section_id: number | null;
  percent: number | null; grade: string | null; failed_subjects: string[];
};
type Pupil = {
  id: number; name: string; status: string; archive_reason: string; enrollment_id: number; section_id: number; roll_no: number | null;
  next_id: number | null; next_status: string | null; next_section_id: number | null; next_source: string | null; next_label: string | null; left_reason: string | null;
};
export type EventInput = { case_id: number; student_id: number; event: string; from_state: string | null; to_state: string; reason: string; details?: object };

async function log(tx: Tx, schoolId: number, actorId: number | null, events: EventInput[]) {
  if (!events.length) return;
  await tx`insert into promotion_events (school_id, case_id, student_id, event, from_state, to_state, reason, details, actor_id)
    select ${schoolId}, e.case_id, e.student_id, e.event, e.from_state, e.to_state, e.reason, coalesce(e.details, '{}'), ${actorId}
    from jsonb_to_recordset(${tx.json(events as never)}) as e(case_id int, student_id int, event text, from_state text, to_state text, reason text, details jsonb)`;
}

export type Placement = { studentId: number; sectionId: number };

/**
 * Give students a place in the destination year. If that year is already running the student moves at once; otherwise
 * the place waits as 'upcoming' until the year starts. Roll numbers continue after those already in the section.
 */
async function place(tx: Tx, o: { schoolId: number; actorId: number | null; reason?: string; from: Year; to: Year; today: string; source: "promotion" | "repeat" | "correction"; list: Placement[] }) {
  if (!o.list.length) return new Map<number, number>();
  await placementContext(tx, { actorId: o.actorId, effectiveOn: o.today, reason: o.reason ?? "" });
  const rows = await tx<{ id: number; student_id: number }[]>`
    with want as (
      select w.student_id, w.section_id, f.id as from_id,
        coalesce((select max(e.roll_no) from student_enrollments e where e.section_id = w.section_id and e.academic_year_id = ${o.to.id} and e.status in ('active','upcoming') and e.student_id <> w.student_id), 0)
          + row_number() over (partition by w.section_id order by f.roll_no nulls last, w.student_id) as roll_no
      from jsonb_to_recordset(${tx.json(o.list.map((p) => ({ student_id: p.studentId, section_id: p.sectionId })))}) as w(student_id int, section_id int)
      left join student_enrollments f on f.student_id = w.student_id and f.academic_year_id = ${o.from.id})
    insert into student_enrollments (school_id, student_id, academic_year_id, section_id, roll_no, status, source, previous_enrollment_id, started_on)
    select ${o.schoolId}, student_id, ${o.to.id}, section_id, roll_no, ${o.to.is_current ? "active" : "upcoming"}, ${o.source}, from_id, ${o.to.is_current ? o.today : null}::date from want
    on conflict (student_id, academic_year_id) do update set section_id = excluded.section_id, status = excluded.status,
      roll_no = case when student_enrollments.section_id = excluded.section_id and student_enrollments.status = 'active' then student_enrollments.roll_no else excluded.roll_no end, source = excluded.source,
      previous_enrollment_id = excluded.previous_enrollment_id, started_on = coalesce(student_enrollments.started_on, excluded.started_on), ended_on = null, updated_at = now()
    returning id, student_id`;
  if (o.to.is_current) await followEnrollments(tx, o.to.id, o.list.map((p) => p.studentId));
  return new Map(rows.map((r) => [r.student_id, r.id]));
}

/** Copy section and roll number from a year's active enrollments to the live student records. */
async function followEnrollments(tx: Tx, yearId: number, studentIds: number[] | null) {
  await tx`select set_config('schoolpay.promoting', 'on', true)`;
  await tx`update students s set section_id = e.section_id, roll_no = e.roll_no from student_enrollments e
    where e.student_id = s.id and e.academic_year_id = ${yearId} and e.status = 'active' and s.status = 'active'
      and (s.section_id is distinct from e.section_id or s.roll_no is distinct from e.roll_no)
      ${studentIds ? tx`and s.id = any(${studentIds}::int[])` : tx``}`;
  await tx`select set_config('schoolpay.promoting', 'off', true)`;
}

type Context = { schoolId: number; from: Year; exam: FinalExam | null; actorId: number | null; today: string; scale: Awaited<ReturnType<typeof getScale>>; policy: PassPolicy };

/** The outcome and figures already on the case, with what was just found as the reason. */
const recorded = (old: CaseRow, d: Decision): Decision => ({ ...d, outcome: old.outcome, percent: old.percent, grade: old.grade, failed: old.failed_subjects });

/** Evaluate one section (or some of its students). All of it is saved, or none of it. */
async function evaluateSection(ctx: Context, sectionId: number, only: number[] | null) {
  return sql.begin(async (tx) => {
    await lock(tx, ctx.schoolId);
    const { from, exam } = ctx;
    // read again under the lock: the year or the exam may have changed while waiting
    const to = (await yearPair(tx, ctx.schoolId, from.id))?.to ?? null;
    const [live] = exam ? await tx<PolicyFields[]>`select status, academic_year_id as year_id, pass_percent, pass_source, pass_subject_rule from exams where id = ${exam.id}` : [];
    const published = live?.status === "published";
    const policy = published ? await examPolicy(ctx.schoolId, live, tx) : ctx.policy;
    const examId = exam?.id ?? 0;
    const pupils = await tx<Pupil[]>`
      select s.id, s.full_name as name, s.status, s.archive_reason, f.id as enrollment_id, f.section_id, f.roll_no,
        n.id as next_id, n.status as next_status, n.section_id as next_section_id, n.source as next_source, nc.name || nse.name as next_label,
        (select t.reason from student_transfers t where t.student_id = s.id and t.kind = 'withdrawal' order by t.id desc limit 1) as left_reason
      from student_enrollments f join students s on s.id = f.student_id
      left join student_enrollments n on n.student_id = s.id and n.academic_year_id = ${to?.id ?? 0} and n.status <> 'cancelled'
      left join sections nse on nse.id = n.section_id left join classes nc on nc.id = nse.class_id
      where f.academic_year_id = ${from.id} and f.section_id = ${sectionId} and f.status not in ('cancelled','upcoming') ${only ? tx`and s.id = any(${only}::int[])` : tx``}
      order by f.roll_no nulls last, s.id`;
    if (!pupils.length) return 0;
    const ids = pupils.map((p) => p.id);
    const cases = await tx<CaseRow[]>`
      select id, student_id, from_section_id, outcome, state, reason_code, reason, fingerprint, forced, flag, to_enrollment_id, to_section_id, percent, grade, failed_subjects from promotion_cases where from_year_id = ${from.id} and student_id = any(${ids}::int[])`;
    const sections = await sectionsIn(tx, ctx.schoolId, to?.id ?? null);
    const here = sections.find((s) => s.id === sectionId)!;
    const judged = await judgeResults(tx, { examId, studentIds: ids, scale: ctx.scale, policy });
    const rule = policyKey(policy);
    // published without a record of its threshold: outcomes already recorded stay, and nobody is placed without staff
    const unrecorded = published && policy.percent === null;
    const caseOf = new Map(cases.map((c) => [c.student_id, c]));

    type Next = { state: CaseState; code: string; reason: string; section?: number; flag?: CaseRow["flag"]; flagReason?: string; keep?: boolean };
    const results: { p: Pupil; d: Decision; print: string; next: Next; old?: CaseRow }[] = [];
    const placements: Placement[] = [];
    const linked = new Map<number, number>();

    for (const p of pupils) {
      const old = caseOf.get(p.id);
      const own = judged.get(p.id)!;
      const print = published ? fingerprint(own.marks, own.hold, rule) : "";
      let d = published ? own.decision
        : { outcome: "pending", code: exam ? "not_published" : "no_final", percent: null, grade: null, failed: [], reason: exam ? `${exam.name} has not been published` : `No exam is marked as the final exam of ${from.name}` } as Decision;

      if (old && (old.state === "promoted" || old.state === "repeating" || old.state === "graduated")) {
        // Already placed. Never move the student from here: compare the result with the one the decision was based on.
        if (!published) {
          if (old.flag === "withdrawn") continue;
          results.push({ p, old, d: { ...d, outcome: old.outcome }, print: old.fingerprint, next: { state: old.state, code: old.reason_code, reason: old.reason, keep: true, flag: "withdrawn", flagReason: "The final result was withdrawn after this decision" } });
          continue;
        }
        if (unrecorded) {
          if (old.flag !== "withdrawn" && sameMarks(print, old.fingerprint)) continue;
          results.push({ p, old, d: recorded(old, d), print, next: { state: old.state, code: old.reason_code, reason: old.reason, keep: true, flag: "result_changed", flagReason: `The result changed after this decision. ${THRESHOLD_UNAVAILABLE}` } });
          continue;
        }
        const same = print === old.fingerprint;
        const why = same && old.flag !== "withdrawn" ? null : conflictWithResult(old, d);
        const flag = why ? "result_changed" : same && old.flag !== "withdrawn" ? old.flag : null;
        if (same && flag === old.flag) continue;
        results.push({ p, old, d, print, next: { state: old.state, code: old.reason_code, reason: old.reason, keep: true, flag, flagReason: why ?? "" } });
        continue;
      }
      if (p.status !== "active") {
        const word = p.status === "transferred" ? "Transferred out or withdrawn" : p.status === "graduated" ? "Completed school" : "No longer enrolled";
        const why = p.left_reason || p.archive_reason;
        d = { ...d, outcome: "left" };
        results.push({ p, old, d, print, next: { state: p.status === "graduated" ? "graduated" : "excluded", code: p.status, reason: why ? `${word}: ${why}` : word } });
        continue;
      }
      if (unrecorded && old && (old.outcome === "pass" || old.outcome === "fail")) {
        if (old.state === "failed" && sameMarks(print, old.fingerprint)) continue;
        results.push({ p, old, d: recorded(old, d), print, next: { state: d.outcome === "pending" ? "pending" : "review", code: d.code, reason: d.reason } });
        continue;
      }
      if (d.outcome !== "pass") {
        const state: CaseState = d.outcome === "fail" ? "failed" : d.outcome === "review" ? "review" : "pending";
        results.push({ p, old, d, print, next: { state, code: d.code, reason: d.reason } });
        continue;
      }
      const dest = nextSection(here, sections);
      let next: Next;
      if ("final" in dest) next = { state: "final_class", code: "highest_class", reason: `${d.reason}. ${here.class_name} is the highest class` };
      else if (!to) next = { state: "blocked", code: "no_next_year", reason: `The academic year after ${from.name} has not been set up` };
      else if ("code" in dest) next = { state: "blocked", code: dest.code, reason: dest.reason };
      // a place carried over when the year started is only a holding place, so promotion may replace it
      else if (p.next_id && !(p.next_source === "carried_over" && p.next_section_id === p.section_id) && p.next_section_id !== dest.section.id)
        next = { state: "blocked", code: "already_enrolled", reason: `Already enrolled in ${p.next_label ?? "no class"} for ${to.name}` };
      else if (p.next_id && p.next_section_id === dest.section.id) {
        linked.set(p.id, p.next_id);
        next = { state: "promoted", code: "passed", reason: d.reason, section: dest.section.id };
      } else if (dest.section.taken >= dest.section.capacity) next = { state: "blocked", code: "section_full", reason: fullReason(dest.section) };
      else {
        dest.section.taken++;
        placements.push({ studentId: p.id, sectionId: dest.section.id });
        next = { state: "promoted", code: "passed", reason: d.reason, section: dest.section.id };
      }
      results.push({ p, old, d, print, next });
    }
    if (!results.length) return 0;

    const placed = to ? await place(tx, { schoolId: ctx.schoolId, actorId: ctx.actorId, from, to, today: ctx.today, source: "promotion", list: placements }) : new Map<number, number>();
    const saved = await tx<{ id: number; student_id: number }[]>`
      insert into promotion_cases as pc (school_id, student_id, from_year_id, from_section_id, exam_id, outcome, percent, grade, failed_subjects, fingerprint, state, reason_code, reason,
        to_year_id, to_section_id, to_enrollment_id, flag, flag_reason, decided_at, pass_percent, pass_source)
      select ${ctx.schoolId}, r.student_id, ${from.id}, ${sectionId}, ${exam?.id ?? null}, r.outcome, r.percent, r.grade, array(select jsonb_array_elements_text(r.failed)), r.print, r.state, r.code, r.reason,
        r.to_year, r.to_section, r.to_enrollment, r.flag, r.flag_reason, case when r.state = 'promoted' and not r.keep then now() end, ${published ? policy.percent : null}, ${published ? policy.source : null}
      from jsonb_to_recordset(${tx.json(results.map(({ p, d, print, next }) => ({
        student_id: p.id, outcome: d.outcome, percent: d.percent === null ? null : Math.round(d.percent * 100) / 100, grade: d.grade, failed: d.failed, print, state: next.state, code: next.code, reason: next.reason, keep: Boolean(next.keep),
        to_year: next.section ? to!.id : null, to_section: next.section ?? null, to_enrollment: next.section ? (placed.get(p.id) ?? linked.get(p.id) ?? null) : null, flag: next.flag ?? null, flag_reason: next.flagReason ?? "",
      })) as never)}) as r(student_id int, outcome text, percent numeric, grade text, failed jsonb, print text, state text, code text, reason text, keep boolean, to_year int, to_section int, to_enrollment int, flag text, flag_reason text)
      on conflict (student_id, from_year_id) do update set exam_id = excluded.exam_id, outcome = excluded.outcome,
        -- a withdrawn result leaves the figures the decision was based on
        percent = case when excluded.flag = 'withdrawn' then pc.percent else excluded.percent end, grade = case when excluded.flag = 'withdrawn' then pc.grade else excluded.grade end,
        failed_subjects = case when excluded.flag = 'withdrawn' then pc.failed_subjects else excluded.failed_subjects end, fingerprint = excluded.fingerprint, state = excluded.state, pass_percent = coalesce(excluded.pass_percent, pc.pass_percent), pass_source = coalesce(excluded.pass_source, pc.pass_source), reason_code = excluded.reason_code, reason = excluded.reason,
        from_section_id = excluded.from_section_id, flag = excluded.flag, flag_reason = excluded.flag_reason, evaluated_at = now(),
        -- a settled case keeps where the student went and who decided it
        to_year_id = coalesce(excluded.to_year_id, case when excluded.state in ('promoted','repeating','graduated') then pc.to_year_id end),
        to_section_id = coalesce(excluded.to_section_id, case when excluded.state in ('promoted','repeating','graduated') then pc.to_section_id end),
        to_enrollment_id = coalesce(excluded.to_enrollment_id, case when excluded.state in ('promoted','repeating','graduated') then pc.to_enrollment_id end),
        decided_at = coalesce(excluded.decided_at, pc.decided_at)
      returning pc.id, pc.student_id`;
    const idOf = new Map(saved.map((r) => [r.student_id, r.id]));
    await log(tx, ctx.schoolId, ctx.actorId, results.flatMap(({ p, old, d, next }) => {
      const base = { case_id: idOf.get(p.id)!, student_id: p.id, from_state: old?.state ?? null, to_state: next.state };
      const result = { percent: d.percent, grade: d.grade, pass_percent: published ? policy.percent : undefined };
      if (next.keep) return [{ ...base, event: next.flag === "withdrawn" ? "result_withdrawn" : next.flag ? "flagged" : "result_updated", reason: next.flagReason || d.reason, details: result }];
      if (old && old.state === next.state && old.reason === next.reason) return []; // nothing new to record
      return [{ ...base, event: next.state === "promoted" ? "promoted" : "evaluated", reason: next.reason, details: { ...result, to_section_id: next.section } }];
    }));
    return results.length;
  });
}

export type RunResult = { sections: number; failed: string[] };

/**
 * Work out promotion for a year, section by section. A section that fails is reported and can be run again on its own;
 * students already settled are left where they are.
 */
export async function evaluateYear(schoolId: number, yearId: number, actorId: number | null, opts: { studentIds?: number[] } = {}): Promise<RunResult> {
  const pair = await yearPair(sql, schoolId, yearId);
  if (!pair) return { sections: 0, failed: [] };
  const [[exam], scale, { today }] = await Promise.all([
    sql<(FinalExam & PolicyFields)[]>`select id, name, status, academic_year_id as year_id, pass_percent, pass_source, pass_subject_rule from exams where school_id = ${schoolId} and academic_year_id = ${yearId} and is_final`,
    getScale(schoolId), schoolClock(schoolId),
  ]);
  const policy = await examPolicy(schoolId, exam ?? { status: "", year_id: yearId, pass_percent: null, pass_source: null, pass_subject_rule: null });
  const sections = await sql<{ id: number; label: string }[]>`
    select se.id, c.name || se.name as label from sections se join classes c on c.id = se.class_id
    where c.school_id = ${schoolId} and exists (select 1 from student_enrollments e where e.section_id = se.id and e.academic_year_id = ${yearId} and e.status not in ('cancelled','upcoming')
      ${opts.studentIds ? sql`and e.student_id = any(${opts.studentIds}::int[])` : sql``}) order by c.grade_level desc, se.name`;
  const ctx: Context = { schoolId, from: pair.from, exam: exam ?? null, actorId, today, scale, policy };
  const failed: string[] = [];
  for (const s of sections) {
    try {
      await evaluateSection(ctx, s.id, opts.studentIds ?? null);
    } catch (e) {
      console.error(`promotion: section ${s.id} failed`, e);
      failed.push(s.label);
    }
  }
  return { sections: sections.length, failed };
}

/** After marks, holds or publication change on a final exam: bring its cases up to date. Does nothing for other exams. */
export async function reevaluateExam(schoolId: number, examId: number, actorId: number | null, studentIds?: number[]) {
  const [e] = await sql<{ academic_year_id: number | null; used: boolean }[]>`
    select academic_year_id, status = 'published' or exists (select 1 from promotion_cases p where p.exam_id = exams.id) as used from exams where id = ${examId} and school_id = ${schoolId} and is_final`;
  if (!e?.academic_year_id || !e.used) return null;
  return evaluateYear(schoolId, e.academic_year_id, actorId, { studentIds });
}

// ── Staff decisions ────────────────────────────────────────────────────
export type Outcomes = { studentId: number; name: string; ok: boolean; message: string }[];
type Full = CaseRow & { name: string; student_status: string; from_year_id: number; from_grade: number; from_class: string; from_label: string; to_status: string | null; unrecorded: boolean };

const loadCase = async (tx: Tx, schoolId: number, id: number) => (await tx<Full[]>`
  select p.id, p.student_id, p.from_section_id, p.outcome, p.state, p.reason_code, p.reason, p.fingerprint, p.forced, p.flag, p.to_enrollment_id, p.to_section_id, p.percent, p.grade, p.failed_subjects, p.from_year_id,
    exists (select 1 from exams x where x.id = p.exam_id and x.status = 'published' and x.pass_percent is null) as unrecorded,
    s.full_name as name, s.status as student_status, c.grade_level as from_grade, c.name as from_class, c.name || se.name as from_label, e.status as to_status
  from promotion_cases p join students s on s.id = p.student_id join sections se on se.id = p.from_section_id join classes c on c.id = se.class_id
  left join student_enrollments e on e.id = p.to_enrollment_id
  where p.id = ${id} and p.school_id = ${schoolId} for update of p`)[0];

/** One transaction per student, so one that can't be done never undoes the others. */
async function each(schoolId: number, ids: number[], work: (tx: Tx, c: Full) => Promise<string>): Promise<Outcomes> {
  const out: Outcomes = [];
  for (const id of ids) {
    let name = "Student", studentId = 0;
    try {
      const message = await sql.begin(async (tx) => {
        await lock(tx, schoolId);
        const c = await loadCase(tx, schoolId, id);
        if (!c) throw new Refusal("This case no longer exists.");
        name = c.name; studentId = c.student_id;
        return work(tx, c);
      });
      out.push({ studentId, name, ok: true, message });
    } catch (e) {
      if (!(e instanceof Refusal)) console.error(`promotion: case ${id} failed`, e);
      out.push({ studentId, name, ok: false, message: e instanceof Refusal ? e.message : "Something went wrong and nothing was changed. Try again." });
    }
  }
  return out;
}
class Refusal extends Error {}

type Decide = { schoolId: number; actorId: number; caseIds: number[] };
const settledMessage = (c: Full) => c.state === "promoted" ? "Already promoted." : c.state === "repeating" ? "Already set to repeat." : c.state === "graduated" ? "Already completed school." : "";

/** Checks a chosen section: same school, a year to go into, a free place, and no other enrollment in the way. */
async function destination(tx: Tx, schoolId: number, c: Full, sectionId: number, moving = false) {
  const to = (await yearPair(tx, schoolId, c.from_year_id))?.to;
  if (!to) throw new Refusal("The next academic year has not been set up.");
  const section = (await sectionsIn(tx, schoolId, to.id)).find((s) => s.id === sectionId);
  if (!section) throw new Refusal("Choose a class and section in this school.");
  const [now] = await tx<{ id: number; section_id: number | null; source: string; label: string | null }[]>`
    select e.id, e.section_id, e.source, c.name || se.name as label from student_enrollments e left join sections se on se.id = e.section_id left join classes c on c.id = se.class_id
    where e.student_id = ${c.student_id} and e.academic_year_id = ${to.id} and e.status <> 'cancelled'`;
  if (now && !moving && !(now.source === "carried_over" && now.section_id === c.from_section_id) && now.section_id !== sectionId) throw new Refusal(`Already enrolled in ${now.label ?? "no class"} for ${to.name}. Correct that enrollment first.`);
  if (now?.section_id !== sectionId && section.taken >= section.capacity) throw new Refusal(`${fullReason(section)}.`);
  return { to, section };
}

async function settle(tx: Tx, o: { schoolId: number; actorId: number; c: Full; state: CaseState; event: string; reason: string; code: string; decision: string; forced?: boolean; rule?: string; to?: Year; section?: SectionInfo; enrollmentId?: number; details?: object }) {
  await tx`update promotion_cases set state = ${o.state}, reason_code = ${o.code}, reason = ${o.reason}, decision_reason = ${o.decision}, forced = ${Boolean(o.forced)}, overridden_rule = ${o.rule ?? ""},
    decided_by = ${o.actorId}, decided_at = now(), flag = null, flag_reason = '', to_year_id = ${o.to?.id ?? null}, to_section_id = ${o.section?.id ?? null}, to_enrollment_id = ${o.enrollmentId ?? null} where id = ${o.c.id}`;
  await log(tx, o.schoolId, o.actorId, [{ case_id: o.c.id, student_id: o.c.student_id, event: o.event, from_state: o.c.state, to_state: o.state, reason: o.decision || o.reason,
    details: { ...(o.rule ? { overridden_rule: o.rule } : {}), result: { outcome: o.c.outcome, percent: o.c.percent }, ...(o.section ? { to: `${o.section.class_name}${o.section.name}`, year: o.to?.name } : {}), ...o.details } }]);
}
async function graduate(tx: Tx, c: Full) {
  // a place carried over into the new year was never used, so the year they finished in is the one that ends
  await tx`update student_enrollments set status = 'cancelled', updated_at = now() where student_id = ${c.student_id} and source = 'carried_over' and status = 'active' and academic_year_id <> ${c.from_year_id}`;
  await tx`update students set status = 'graduated', archived_at = coalesce(archived_at, now()), archive_reason = 'Completed school' where id = ${c.student_id} and status = 'active'`;
  await tx`update student_enrollments set status = 'graduated', updated_at = now() where student_id = ${c.student_id} and academic_year_id = ${c.from_year_id}`;
}
const label = (s: SectionInfo) => `${s.class_name}${s.name}`;

const NEEDS_REVIEW = `${THRESHOLD_UNAVAILABLE}. Choose “Check again”, then decide with a reason.`;

/** A student who passed but was blocked goes to the section staff chose. No rule is overridden. */
export async function placePassed({ schoolId, actorId, caseIds, sectionId }: Decide & { sectionId: number }) {
  const { today } = await schoolClock(schoolId);
  return each(schoolId, caseIds, async (tx, c) => {
    if (settledMessage(c)) throw new Refusal(settledMessage(c));
    if (c.state !== "blocked") throw new Refusal("Only a student who passed and was blocked can be placed this way.");
    if (c.unrecorded) throw new Refusal(NEEDS_REVIEW);
    const { to, section } = await destination(tx, schoolId, c, sectionId);
    if (section.grade <= c.from_grade) throw new Refusal(`Choose a class above ${c.from_class}.`);
    const placed = await place(tx, { schoolId, actorId, from: (await yearPair(tx, schoolId, c.from_year_id))!.from, to, today, source: "promotion", list: [{ studentId: c.student_id, sectionId }] });
    await settle(tx, { schoolId, actorId, c, state: "promoted", event: "promoted", code: "passed", reason: c.percent === null ? "Passed" : `Passed with ${c.percent.toFixed(1)}%`, decision: "", to, section, enrollmentId: placed.get(c.student_id), details: { chosen_by_staff: true } });
    return `Promoted to ${label(section)} for ${to.name}.`;
  });
}

/** Repeat the class next year: same section unless another one of the same class is chosen. */
export async function confirmRepeat({ schoolId, actorId, caseIds, sectionId, note }: Decide & { sectionId?: number; note: string }) {
  const { today } = await schoolClock(schoolId);
  return each(schoolId, caseIds, async (tx, c) => {
    if (settledMessage(c)) throw new Refusal(settledMessage(c));
    if (c.state !== "failed" && c.state !== "review") throw new Refusal("Only a student who did not pass, or whose result needs a decision, can repeat the class.");
    if (c.unrecorded && note.trim().length < 10) throw new Refusal(`${THRESHOLD_UNAVAILABLE}. Give a reason of at least 10 characters in the note.`);
    const { to, section } = await destination(tx, schoolId, c, sectionId ?? c.from_section_id!);
    if (section.grade !== c.from_grade) throw new Refusal(`Choose a section of ${c.from_class}.`);
    const placed = await place(tx, { schoolId, actorId, from: (await yearPair(tx, schoolId, c.from_year_id))!.from, to, today, source: "repeat", list: [{ studentId: c.student_id, sectionId: section.id }] });
    await settle(tx, { schoolId, actorId, c, state: "repeating", event: "repeat_confirmed", code: c.reason_code, reason: c.reason, decision: note, to, section, enrollmentId: placed.get(c.student_id) });
    return `Will repeat in ${label(section)} for ${to.name}.`;
  });
}

/** Highest class, passed: complete school through the existing 'graduated' status. */
export async function completeSchool({ schoolId, actorId, caseIds }: Decide) {
  return each(schoolId, caseIds, async (tx, c) => {
    if (settledMessage(c)) throw new Refusal(settledMessage(c));
    if (c.state !== "final_class") throw new Refusal("Only a student who passed the highest class can complete school.");
    if (c.unrecorded) throw new Refusal(NEEDS_REVIEW);
    await settle(tx, { schoolId, actorId, c, state: "graduated", event: "graduated", code: "highest_class", reason: c.reason, decision: "" });
    await graduate(tx, c);
    return "Completed school.";
  });
}

/** Academic rules an override may set aside. Leaving school, missing setup and full sections are not among them. */
export const canForce = (c: { state: CaseState }) => c.state === "failed" || c.state === "review" || c.state === "pending";

export async function forcePromote({ schoolId, actorId, caseIds, to: target, reason }: Decide & { to: number | "complete"; reason: string }) {
  const { today } = await schoolClock(schoolId);
  return each(schoolId, caseIds, async (tx, c) => {
    if (reason.trim().length < 10) throw new Refusal("Give a reason of at least 10 characters.");
    if (settledMessage(c)) throw new Refusal(settledMessage(c));
    if (c.student_status !== "active" || c.state === "excluded") throw new Refusal("This student has left the school. Re-admit them first.");
    if (!canForce(c)) throw new Refusal(c.state === "blocked" ? "This student passed. Clear the blocker or choose a section instead of forcing." : "This student passed the highest class. Use “Complete school”.");
    const decision = { schoolId, actorId, c, event: "forced", code: "forced", decision: reason.trim(), forced: true, rule: c.reason, reason: `Force promoted. Rule overridden: ${c.reason}` };
    if (target === "complete") {
      const sections = await sectionsIn(tx, schoolId, null);
      if (sections.some((s) => s.grade > c.from_grade)) throw new Refusal(`${c.from_class} is not the highest class. Choose the class to promote into.`);
      await settle(tx, { ...decision, state: "graduated" });
      await graduate(tx, c);
      return "Completed school by override.";
    }
    const { to, section } = await destination(tx, schoolId, c, target);
    if (section.grade <= c.from_grade) throw new Refusal(`Choose a class above ${c.from_class}.`);
    const placed = await place(tx, { schoolId, actorId, from: (await yearPair(tx, schoolId, c.from_year_id))!.from, to, today, source: "promotion", list: [{ studentId: c.student_id, sectionId: section.id }] });
    await settle(tx, { ...decision, state: "promoted", to, section, enrollmentId: placed.get(c.student_id) });
    return `Force promoted to ${label(section)} for ${to.name}.`;
  });
}

/** The class the rules point to for a student's result: the next class after a pass, the same section otherwise. */
export function recommended(c: { outcome: string; from_grade: number | null; from_section_id: number | null }, sections: SectionInfo[]): SectionInfo | null {
  const here = sections.find((s) => s.id === c.from_section_id);
  if (!here || (c.outcome !== "pass" && c.outcome !== "fail")) return null;
  if (c.outcome === "fail") return here;
  const next = nextSection(here, sections);
  return "section" in next ? next.section : null;
}
/** Identifies where a case stands, so an edit based on an older view is refused. */
export const placementKey = (c: { state: string; to_section_id: number | null }) => `${c.state}:${c.to_section_id ?? ""}`;

// ── Corrections ────────────────────────────────────────────────────────
export type Impact = { started_on: string | null; attendance: number; invoices: number; invoiced: number; paid: number; marks: number; homework: number };

/** Records made for the student in the destination class. They all stay with the student whatever is decided. */
export async function destinationImpact(q: Tx | typeof sql, enrollmentId: number | null): Promise<Impact> {
  const none: Impact = { started_on: null, attendance: 0, invoices: 0, invoiced: 0, paid: 0, marks: 0, homework: 0 };
  if (!enrollmentId) return none;
  const [r] = await q<Impact[]>`
    select e.started_on::text,
      (select count(*) from attendance a where a.student_id = e.student_id and a.on_date >= e.started_on)::int as attendance,
      i.n as invoices, i.billed as invoiced, i.paid,
      (select count(*) from exam_marks m join exams x on x.id = m.exam_id where m.student_id = e.student_id and x.academic_year_id = e.academic_year_id and m.marks is not null)::int as marks,
      (select count(*) from homework_submissions h join homework hw on hw.id = h.homework_id where h.student_id = e.student_id and hw.section_id = e.section_id and h.submitted_at >= e.started_on)::int as homework
    from student_enrollments e
    cross join lateral (select count(*)::int as n, coalesce(sum(amount - discount + fine), 0) as billed, coalesce(sum(paid), 0) as paid from invoices where student_id = e.student_id and status <> 'void' and issued_on >= e.started_on) i
    where e.id = ${enrollmentId} and e.started_on is not null`;
  return r ?? none;
}
export const hasImpact = (i: Impact) => i.attendance + i.invoices + i.marks + i.homework > 0;

/**
 * Put right a decision that no longer fits: keep it, move the student to another class, or take back a place that
 * hasn't started. Attendance, invoices and marks already recorded are counted first and never removed.
 */
export async function correctCase({ schoolId, actorId, caseId, action, reason, acknowledged, override, seen }: {
  schoolId: number; actorId: number; caseId: number; action: "keep" | "undo" | { sectionId: number }; reason: string; acknowledged: boolean;
  /** Staff agreed to go against the result. */
  override?: boolean;
  /** The placement shown when the page was opened, to notice that someone else changed it since. */
  seen?: string;
}): Promise<Outcomes[number]> {
  const { today } = await schoolClock(schoolId);
  const [done] = await each(schoolId, [caseId], async (tx, c) => {
    if (reason.trim().length < 10) throw new Refusal("Give a reason of at least 10 characters.");
    if (!settledMessage(c)) throw new Refusal("There is no promotion to correct for this student.");
    const event = { case_id: c.id, student_id: c.student_id, from_state: c.state, reason: reason.trim() };
    if (typeof action === "object" && c.state !== "graduated" && action.sectionId === c.to_section_id) throw new Refusal("The student is already in that section. Choose “Keep” instead.");
    if (seen !== undefined && seen !== placementKey(c)) throw new Refusal("Someone else changed this placement after you opened it. Reload the page and check before saving.");
    if (action === "keep") {
      await tx`update promotion_cases set flag = null, flag_reason = '', decided_by = ${actorId}, decided_at = now(), decision_reason = ${reason.trim()} where id = ${c.id}`;
      await log(tx, schoolId, actorId, [{ ...event, event: "kept", to_state: c.state, details: { flag: c.flag } }]);
      return "Kept as it is. The review is closed.";
    }
    if (c.state === "graduated" && c.student_status !== "active") {
      if (action === "undo") throw new Refusal("Choose the class the student should return to.");
      const [elsewhere] = await tx`select 1 from students o join students s on s.learner_id = o.learner_id where s.id = ${c.student_id} and o.id <> s.id and o.status = 'active'`;
      if (elsewhere) throw new Refusal("This student is now enrolled at another school.");
      await tx`update students set status = 'active', archived_at = null, archive_reason = '' where id = ${c.student_id}`;
    }
    if (action === "undo") {
      if (c.to_status !== "upcoming") throw new Refusal("The new year has started for this student, so the place can't be taken back. Choose the class they should be in.");
      await tx`update student_enrollments set status = 'cancelled', updated_at = now() where id = ${c.to_enrollment_id}`;
      await tx`update promotion_cases set state = 'pending', reason_code = 'undone', reason = 'Promotion taken back by staff', forced = false, overridden_rule = '', decision_reason = ${reason.trim()}, fingerprint = '',
        decided_by = ${actorId}, decided_at = now(), flag = null, flag_reason = '', to_year_id = null, to_section_id = null, to_enrollment_id = null where id = ${c.id}`;
      await log(tx, schoolId, actorId, [{ ...event, event: "undone", to_state: "pending" }]);
      return "Promotion taken back. Check again to apply the current result.";
    }
    const impact = await destinationImpact(tx, c.to_enrollment_id);
    if (hasImpact(impact) && !acknowledged) throw new Refusal("Records already exist in the current class. Read them and tick the box to confirm.");
    const { to, section } = await destination(tx, schoolId, c, action.sectionId, true);
    if (section.grade < c.from_grade) throw new Refusal(`Choose ${c.from_class} or a class above it.`);
    const state: CaseState = section.grade === c.from_grade ? "repeating" : "promoted";
    // moving up without a passing result, or repeating despite one, goes against the result and is recorded as an override
    const forced = overridesResult(c.outcome, c.from_grade, section.grade);
    if (forced && !override) throw new Refusal("This placement goes against the result. Tick the box to use Force promotion for it.");
    const placed = await place(tx, { schoolId, actorId, from: (await yearPair(tx, schoolId, c.from_year_id))!.from, to, today, source: "correction", reason: reason.trim(), list: [{ studentId: c.student_id, sectionId: section.id }] });
    const [was] = await tx<{ label: string }[]>`select cl.name || se.name as label from sections se join classes cl on cl.id = se.class_id where se.id = ${c.to_section_id}`;
    await settle(tx, { schoolId, actorId, c, state, event: "corrected", code: "corrected", reason: `Corrected by staff to ${label(section)}`, decision: reason.trim(), forced, rule: forced ? `Result: ${c.outcome}${c.percent === null ? "" : ` (${c.percent.toFixed(1)}%)`}` : "", to, section,
      enrollmentId: placed.get(c.student_id), details: { from_class: was?.label ?? null, recommended: ((r) => (r ? label(r) : null))(recommended(c, await sectionsIn(tx, schoolId, to.id))), records_kept: impact } });
    return `${state === "repeating" ? "Will repeat" : "Moved to"} ${state === "repeating" ? "in " : ""}${label(section)} for ${to.name}.`;
  });
  return done;
}

// ── Starting a year ────────────────────────────────────────────────────
export type YearStart = { ok: true; moved: number; carried: number } | { ok: false; error: string };

/**
 * Make a year current. Places held for it become live, the finished year's enrollments are closed, and students still
 * without a decision stay in their class until one is made. Runs inside the caller's transaction.
 */
export async function startAcademicYear(tx: Tx, schoolId: number, yearId: number, today: string): Promise<YearStart> {
  await lock(tx, schoolId);
  await placementContext(tx, { actorId: null, effectiveOn: today, reason: "" });
  const [next] = await tx<Year[]>`select id, name, starts_on::text, ends_on::text, is_current from academic_years where id = ${yearId} and school_id = ${schoolId}`;
  if (!next) return { ok: false, error: "missing" };
  if (next.is_current) return { ok: true, moved: 0, carried: 0 };
  const [now] = await tx<Year[]>`select id, name, starts_on::text, ends_on::text, is_current from academic_years where school_id = ${schoolId} and is_current order by starts_on desc limit 1`;
  if (now && next.starts_on < now.starts_on) {
    // Going back is only for fixing a wrong setup: once a year has closed classes, reopening it would rewrite history.
    const [closed] = await tx`select 1 from student_enrollments where academic_year_id = ${next.id} and status in ('completed','graduated') limit 1`;
    if (closed) return { ok: false, error: "closed" };
    await tx`update student_enrollments e set academic_year_id = ${next.id}, updated_at = now() where e.academic_year_id = ${now.id} and e.status = 'active'
      and not exists (select 1 from student_enrollments o where o.student_id = e.student_id and o.academic_year_id = ${next.id})`;
  } else if (now) {
    await tx`update student_enrollments set status = 'completed', ended_on = least(${today}::date, ${now.ends_on}::date), updated_at = now() where academic_year_id = ${now.id} and status = 'active'`;
  }
  await tx`update academic_years set is_current = (id = ${next.id}) where school_id = ${schoolId} and is_current is distinct from (id = ${next.id})`;
  const started = await tx`
    update student_enrollments e set status = 'active', started_on = coalesce(e.started_on, ${today}::date), updated_at = now()
    from students s where s.id = e.student_id and s.status = 'active' and e.academic_year_id = ${next.id} and e.status = 'upcoming'`;
  const carried = await tx`
    insert into student_enrollments (school_id, student_id, academic_year_id, section_id, roll_no, status, source, previous_enrollment_id, started_on)
    select s.school_id, s.id, ${next.id}, s.section_id, s.roll_no, 'active', 'carried_over', p.id, ${today}::date
    from students s left join student_enrollments p on p.student_id = s.id and p.academic_year_id = ${now?.id ?? 0}
    where s.school_id = ${schoolId} and s.status = 'active'
      and not exists (select 1 from student_enrollments e where e.student_id = s.id and e.academic_year_id = ${next.id} and e.status <> 'cancelled')
    on conflict (student_id, academic_year_id) do update set section_id = excluded.section_id, roll_no = excluded.roll_no, status = 'active', source = 'carried_over', started_on = excluded.started_on, ended_on = null, updated_at = now()`;
  await followEnrollments(tx, next.id, null);
  return { ok: true, moved: started.count, carried: carried.count };
}
