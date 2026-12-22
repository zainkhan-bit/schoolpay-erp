import "server-only";
import type { TransactionSql } from "postgres";
import { sql } from "./db";
import { schoolClock } from "./school-filters";

type Tx = TransactionSql;
type Db = Tx | typeof sql;

/** One lock per school for everything that places students, so simultaneous changes run one after the other. */
export const lockPlacements = (tx: Tx, schoolId: number) => tx`select pg_advisory_xact_lock(hashtext('schoolpay.promotion'), ${schoolId})`;

/** Who is changing a placement, from when and why. The database stores it with the student's history. */
export const placementContext = (tx: Tx, o: { actorId: number | null; effectiveOn: string; reason: string }) =>
  tx`select set_config('schoolpay.actor', ${o.actorId === null ? "" : String(o.actorId)}, true), set_config('schoolpay.effective_on', ${o.effectiveOn}, true), set_config('schoolpay.reason', ${o.reason}, true)`;

export type SectionPlaces = { id: number; name: string; label: string; class_id: number; capacity: number; students: number };
/** The sections of a class with the students in them today. */
export const sectionPlaces = (q: Db, schoolId: number, classId: number) => q<SectionPlaces[]>`
  select se.id, se.name, c.name || se.name as label, c.id as class_id, se.capacity, (select count(*) from students s where s.section_id = se.id and s.status = 'active')::int as students
  from sections se join classes c on c.id = se.class_id where c.school_id = ${schoolId} and c.id = ${classId} order by se.name`;

export type CurrentPlacement = {
  student: string; status: string; section_id: number | null; label: string | null; class_id: number | null; roll_no: number | null;
  enrollment_id: number | null; enrollment_status: string | null; year: string | null; since: string | null;
};
export async function currentPlacement(q: Db, schoolId: number, studentId: number) {
  const [p] = await q<CurrentPlacement[]>`
    select s.full_name as student, s.status, s.section_id, c.name || se.name as label, c.id as class_id, s.roll_no, e.id as enrollment_id, e.status as enrollment_status, y.name as year,
      (select x.starts_on::text from enrollment_sections x where x.enrollment_id = e.id order by x.starts_on desc limit 1) as since
    from students s left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id
    left join academic_years y on y.school_id = s.school_id and y.is_current
    left join student_enrollments e on e.student_id = s.id and e.academic_year_id = y.id
    where s.id = ${studentId} and s.school_id = ${schoolId}`;
  return p ?? null;
}

export type SinceRecords = { attendance: number; invoices: number; marks: number; homework: number };
/** Records dated on or after the move. They stay with the student; attendance and fees then count under the new section. */
export async function recordsSince(q: Db, studentId: number, on: string) {
  const [r] = await q<SinceRecords[]>`
    select (select count(*) from attendance where student_id = ${studentId} and on_date >= ${on})::int as attendance,
      (select count(*) from invoices where student_id = ${studentId} and status <> 'void' and issued_on >= ${on})::int as invoices,
      (select count(distinct m.exam_id) from exam_marks m join exams x on x.id = m.exam_id where m.student_id = ${studentId} and m.marks is not null and x.ends_on >= ${on})::int as marks,
      (select count(*) from homework_submissions where student_id = ${studentId} and submitted_at >= ${on}::date)::int as homework`;
  return r;
}
const plural = (n: number, one: string, many = `${one}s`) => n ? `${n} ${n === 1 ? one : many}` : "";
export const describeRecords = (r: SinceRecords) => [plural(r.attendance, "attendance day"), plural(r.invoices, "invoice"), plural(r.marks, "exam with marks", "exams with marks"), plural(r.homework, "homework submission")].filter(Boolean).join(", ");

export type MoveResult = { ok: true; message: string; changed: boolean } | { ok: false; message: string; confirm?: string };

/** Move one student to another section of the same class from a date. Records already made stay as they are. */
export async function moveSection(o: { schoolId: number; actorId: number; studentId: number; fromSectionId: number; sectionId: number; effectiveOn: string; reason: string; acknowledged: boolean }): Promise<MoveResult> {
  const no = (message: string, confirm?: string): MoveResult => ({ ok: false, message, confirm });
  const reason = o.reason.trim();
  if (reason.length < 10) return no("Give a reason of at least 10 characters.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.effectiveOn) || Number.isNaN(Date.parse(o.effectiveOn))) return no("Choose the date the move takes effect.");
  const { today } = await schoolClock(o.schoolId);
  if (o.effectiveOn > today) return no("The date can’t be in the future. Record the move on the day it happens.");
  return sql.begin(async (tx) => {
    await lockPlacements(tx, o.schoolId);
    await tx`select 1 from students where id = ${o.studentId} and school_id = ${o.schoolId} for update`;
    const now = await currentPlacement(tx, o.schoolId, o.studentId);
    if (!now) return no("This student no longer exists.");
    if (now.section_id === o.sectionId) return { ok: true, changed: false, message: `${now.student} is already in ${now.label}. Nothing was changed.` };
    if (now.section_id !== o.fromSectionId) return no(`Someone else moved this student to ${now.label ?? "no class"} after you opened this page. Reload and check before moving again.`);
    if (now.status !== "active" || now.enrollment_status !== "active" || !now.enrollment_id) return no("Only a student enrolled in the current academic year can change section.");
    if (now.since && o.effectiveOn < now.since) return no(`The student has been in ${now.label} only since ${now.since}. Choose that date or later.`);
    const places = await sectionPlaces(tx, o.schoolId, now.class_id!);
    const to = places.find((s) => s.id === o.sectionId);
    if (!to) return no("Choose another section of the same class. A different class is decided under Promotions.");
    if (to.students >= to.capacity) return no(`${to.label} is full (${to.students} of ${to.capacity} places taken).`);
    const since = describeRecords(await recordsSince(tx, o.studentId, o.effectiveOn));
    if (since && !o.acknowledged) return no("Records already exist from that date on. Read them and tick the box to confirm.", `From ${o.effectiveOn} there are already ${since}. They stay on the student’s record. From that date, attendance and fees count under ${to.label}.`);
    await placementContext(tx, { actorId: o.actorId, effectiveOn: o.effectiveOn, reason });
    const [{ roll }] = await tx<{ roll: number }[]>`
      update students s set section_id = ${to.id}, roll_no = (select coalesce(max(x.roll_no), 0) + 1 from students x where x.section_id = ${to.id}) where s.id = ${o.studentId} returning roll_no as roll`;
    // a promotion that led to this year's class keeps pointing at the student's place
    await tx`with moved as (update promotion_cases set to_section_id = ${to.id} where to_enrollment_id = ${now.enrollment_id} returning id, state)
      insert into promotion_events (school_id, case_id, student_id, event, from_state, to_state, reason, details, actor_id)
      select ${o.schoolId}, id, ${o.studentId}, 'section_moved', state, state, ${reason}, ${tx.json({ from_class: now.label, to: to.label, year: now.year, effective_on: o.effectiveOn })}, ${o.actorId} from moved`;
    await tx`insert into notifications (user_id, title, body, link)
      select distinct u, 'Section changed', ${`${now.student} is in ${to.label} from ${o.effectiveOn}. Roll number ${roll}.`}, case when u = s.user_id then '/student' else '/parent' end
      from students s left join guardians g on g.id = s.guardian_id cross join lateral unnest(array[s.user_id, g.user_id]) u where s.id = ${o.studentId} and u is not null`;
    return { ok: true, changed: true, message: `Moved from ${now.label} to ${to.label}. New roll number: ${roll}.` };
  });
}

export type DatedSection = { id: number; year: string; label: string | null; roll_no: number | null; starts_on: string; ends_on: string | null };
/** Every section a student has been in, with dates, newest first. */
export const datedSections = (schoolId: number, studentId: number) => sql<DatedSection[]>`
  select x.id, y.name as year, c.name || se.name as label, x.roll_no, x.starts_on::text, x.ends_on::text from enrollment_sections x join student_enrollments e on e.id = x.enrollment_id
  join academic_years y on y.id = e.academic_year_id left join sections se on se.id = x.section_id left join classes c on c.id = se.class_id
  where x.school_id = ${schoolId} and x.student_id = ${studentId} order by x.starts_on desc, x.id desc`;
