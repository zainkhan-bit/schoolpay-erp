import "server-only";
import type { TransactionSql } from "postgres";
import { assignmentDays, countCoverage, describeDays, isCoverage, KIND_LABEL, lessonStatus, overlaps, planLessons, type Clash, type CoverRow, type Kind, type Coverage, type Lesson, type LessonSlot, type PeriodStatus } from "./assignments-core";
import { addDays } from "./date-range";
import { sql } from "./db";
import { schoolClock } from "./school-filters";

type Db = TransactionSql | typeof sql;
export type AssignmentInput = {
  kind: Kind; classId: number | null; sectionId: number | null; allSections: boolean; employeeId: number; replacesId: number | null;
  startsOn: string; endsOn: string | null; weekdays: number[] | null; teaches: boolean; note: string;
};
export type AssignmentRow = {
  id: number; kind: Kind; class_id: number | null; section_id: number | null; all_sections: boolean; employee_id: number; replaces_id: number | null; starts_on: string; ends_on: string | null;
  weekdays: number[] | null; teaches: boolean; note: string; skips: string[]; created_by: number | null; teacher: string; replaces: string | null; scope: string; scope_class_id: number | null; cancelled: boolean;
  created_by_name: string | null; created_at: string; ended_by_name: string | null; end_reason: string; ended_at: string | null; lessons: number;
};
const lock = (tx: TransactionSql, schoolId: number) => tx`select pg_advisory_xact_lock(hashtext('schoolpay.assignments'), ${schoolId})`;
export const nice = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const rows = (q: Db, schoolId: number, where: ReturnType<typeof sql>, tail = sql`order by a.starts_on desc, a.id desc`) => q<AssignmentRow[]>`
  select a.id, a.kind, a.class_id, a.section_id, a.all_sections, a.employee_id, a.replaces_id, a.starts_on::text, a.ends_on::text, a.weekdays, a.teaches, a.note, a.skips, a.created_by, e.name as teacher, r.name as replaces,
    case when a.section_id is not null then sc.name || se.name when a.class_id is not null then c.name || case when a.kind = 'class_teacher' and not a.all_sections then '' else ' (all sections)' end else 'All lessons of ' || r.name end as scope, coalesce(a.class_id, se.class_id) as scope_class_id,
    a.cancelled_at is not null as cancelled, u.name as created_by_name, a.created_at::text, eu.name as ended_by_name, a.end_reason, a.ended_at::text,
    (select count(*) from cover_assignments ca where ca.assignment_id = a.id)::int as lessons
  from teacher_assignments a join employees e on e.id = a.employee_id left join employees r on r.id = a.replaces_id
  left join classes c on c.id = a.class_id left join sections se on se.id = a.section_id left join classes sc on sc.id = se.class_id
  left join users u on u.id = a.created_by left join users eu on eu.id = a.ended_by
  where a.school_id = ${schoolId} ${where} ${tail}`;

/** Holiday dates in a range, from the school calendar. */
async function holidaysIn(q: Db, schoolId: number, from: string, to: string, timezone: string) {
  const r = await q<{ d: string }[]>`
    select distinct d::date::text as d from calendar_events ev
    cross join lateral generate_series(greatest((ev.starts_at at time zone ${timezone})::date, ${from}::date), least((coalesce(ev.ends_at, ev.starts_at) at time zone ${timezone})::date, ${to}::date), interval '1 day') d
    where ev.school_id = ${schoolId} and ev.kind = 'holiday' and (ev.starts_at at time zone ${timezone})::date <= ${to}::date and (coalesce(ev.ends_at, ev.starts_at) at time zone ${timezone})::date >= ${from}::date`;
  return new Set(r.map((x) => x.d));
}

type Scope = Pick<AssignmentInput, "classId" | "sectionId" | "employeeId" | "replacesId" | "startsOn" | "weekdays"> & { endsOn: string };
/** Days, lessons and clashes of an assignment that takes lessons. Past days are left alone. */
async function plan(q: Db, schoolId: number, a: Scope, today: string, timezone: string, assignmentId = 0) {
  const from = a.startsOn > today ? a.startsOn : today;
  if (from > a.endsOn) return { days: [] as string[], lessons: [] as Lesson[], clashes: [] as Clash[] };
  const holidays = await holidaysIn(q, schoolId, from, a.endsOn, timezone);
  const days = assignmentDays(from, a.endsOn, a.weekdays, holidays);
  const slots = await q<LessonSlot[]>`
    select ts.id as slot_id, se.id as section_id, c.name || se.name as section, coalesce(su.name, 'Lesson') as subject, ts.day_of_week as dow, ts.period, to_char(ts.starts_at, 'HH24:MI') as starts_at, ts.teacher_id, e.name as teacher
    from timetable_slots ts join sections se on se.id = ts.section_id join classes c on c.id = se.class_id left join subjects su on su.id = ts.subject_id left join employees e on e.id = ts.teacher_id
    where c.school_id = ${schoolId} and (ts.subject_id is not null or ts.teacher_id is not null)
      and (ts.teacher_id = ${a.employeeId} or (${a.sectionId ? sql`se.id = ${a.sectionId}` : a.classId ? sql`c.id = ${a.classId}` : sql`true`} ${a.replacesId ? sql`and ts.teacher_id = ${a.replacesId}` : sql``}))`;
  const own = slots.filter((s) => s.teacher_id === a.employeeId);
  const targets = slots.filter((s) => s.teacher_id !== a.employeeId);
  const covers = await q<CoverRow[]>`
    select ca.slot_id, c.name || se.name as section, ts.period, ca.on_date::text, ca.cover_teacher_id as cover_id, e.name as cover
    from cover_assignments ca join timetable_slots ts on ts.id = ca.slot_id join sections se on se.id = ts.section_id join classes c on c.id = se.class_id join employees e on e.id = ca.cover_teacher_id
    where ca.school_id = ${schoolId} and ca.on_date between ${from} and ${a.endsOn} and ca.assignment_id is distinct from ${assignmentId}
      and (ca.cover_teacher_id = ${a.employeeId} or ca.slot_id = any(${slots.map((s) => s.slot_id)}::int[]))`;
  const awayRows = await q<{ d: string; reason: string }[]>`
    select d::date::text as d, 'on approved leave' as reason from leave_requests l cross join lateral generate_series(greatest(l.from_date, ${from}::date), least(l.to_date, ${a.endsOn}::date), interval '1 day') d where l.employee_id = ${a.employeeId} and l.status = 'approved' and l.from_date <= ${a.endsOn} and l.to_date >= ${from}
    union select on_date::text, 'marked ' || status from staff_attendance where employee_id = ${a.employeeId} and on_date between ${from} and ${a.endsOn} and status in ('absent','leave')`;
  return { days, ...planLessons({ employeeId: a.employeeId, days, targets, own, covers, away: new Map(awayRows.map((r) => [r.d, r.reason])) }) };
}

export type RoleConflict = { id: number; text: string };
export type Preview = {
  key: string; days: number; hasTimetable: boolean; lessons: number; clashes: Clash[]; clashCount: number; roles: RoleConflict[];
  /** The first affected days, with the periods taken and who is responsible. */
  schedule: { date: string; periods: number[]; clashes: number }[];
};
export type SaveResult = { ok: true; id: number; message: string; replayed?: boolean } | { ok: false; error?: string; preview?: Preview };

export const takesLessons = (a: { kind: Kind; teaches: boolean }) => isCoverage(a.kind) || a.teaches;

async function check(q: Db, schoolId: number, a: AssignmentInput, today: string): Promise<string | null> {
  const iso = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
  if (!iso(a.startsOn) || (a.endsOn !== null && !iso(a.endsOn))) return "Choose the dates.";
  if (a.endsOn !== null && a.endsOn < a.startsOn) return "The last day is before the first day.";
  if (takesLessons(a) && !a.endsOn) return "Choose the last day. Lessons are reserved up to that day.";
  if (isCoverage(a.kind) && a.startsOn < today) return "Coverage can’t start in the past.";
  if (a.endsOn && takesLessons(a) && a.endsOn > addDays(a.startsOn, 370)) return "Choose at most one school year.";
  if (a.weekdays && (!a.weekdays.length || a.weekdays.some((d) => !Number.isInteger(d) || d < 1 || d > 6))) return "Choose at least one weekday.";
  if (a.kind === "class_teacher" ? !a.classId || a.sectionId : a.kind === "section_teacher" ? !a.sectionId : !a.classId && !a.sectionId && !(a.kind === "substitute" && a.replacesId)) return "Choose the class or section.";
  if (a.replacesId === a.employeeId) return "A teacher can’t replace themselves.";
  const [ok] = await q<{ teacher: boolean; replaces: boolean; section: boolean; cls: boolean }[]>`
    select exists (select 1 from employees where id = ${a.employeeId} and school_id = ${schoolId} and status = 'active') as teacher,
      (${a.replacesId}::int is null or exists (select 1 from employees where id = ${a.replacesId} and school_id = ${schoolId})) as replaces,
      (${a.sectionId}::int is null or exists (select 1 from sections se join classes c on c.id = se.class_id where se.id = ${a.sectionId} and c.school_id = ${schoolId})) as section,
      (${a.classId}::int is null or exists (select 1 from classes where id = ${a.classId} and school_id = ${schoolId})) as cls`;
  if (!ok.teacher) return "Choose a teacher who works at this school now.";
  if (!ok.replaces || !ok.section || !ok.cls) return "Choose a class, section and teacher of this school.";
  return null;
}

/** Other assignments for the same role or the same day, which would leave two people responsible. */
async function sameRole(q: Db, schoolId: number, a: AssignmentInput, days: string[]): Promise<AssignmentRow[]> {
  const near = await rows(q, schoolId, sql`and a.cancelled_at is null and (a.ends_on is null or a.ends_on >= ${a.startsOn})`);
  const mine = { starts_on: a.startsOn, ends_on: a.endsOn };
  if (!isCoverage(a.kind)) return near.filter((r) => r.kind === a.kind && overlaps(r, mine) && (a.kind === "class_teacher" ? r.class_id === a.classId : r.section_id === a.sectionId)).concat(
    // one teacher for the whole class takes over from the sections' own teachers
    a.kind === "class_teacher" && a.allSections ? near.filter((r) => r.kind === "section_teacher" && r.scope_class_id === a.classId && overlaps(r, mine)) : []);
  const [scope] = a.sectionId ? await q<{ class_id: number }[]>`select class_id from sections where id = ${a.sectionId}` : [{ class_id: a.classId }];
  const out: AssignmentRow[] = [];
  for (const r of near) {
    // covering for a named teacher only takes that teacher's lessons, so it can share the day with cover for someone else
    if (!isCoverage(r.kind) || !overlaps(r, mine) || r.replaces_id !== a.replacesId) continue;
    const anywhere = r.scope_class_id === null || scope.class_id === null;
    if (!anywhere && (r.scope_class_id !== scope.class_id || (a.sectionId && r.section_id && r.section_id !== a.sectionId))) continue;
    const other = new Set(assignmentDays(r.starts_on > a.startsOn ? r.starts_on : a.startsOn, r.ends_on! < a.endsOn! ? r.ends_on! : a.endsOn!, r.weekdays, new Set()));
    if (days.some((d) => other.has(d))) out.push(r);
  }
  return out;
}

const describe = (r: Pick<AssignmentRow, "teacher" | "kind" | "scope" | "starts_on" | "ends_on" | "weekdays">) =>
  `${r.teacher} is ${KIND_LABEL[r.kind].toLowerCase()} for ${r.scope} from ${nice(r.starts_on)}${r.ends_on ? ` to ${nice(r.ends_on)}` : ", no end date"}${r.weekdays ? ` (${describeDays(r.weekdays)})` : ""}`;

/**
 * Check an assignment and, when `seen` matches what staff were shown, save it. The check runs again inside the save,
 * so a clash that appears in between is shown instead of being booked.
 */
export async function assignTeacher(schoolId: number, actorId: number, a: AssignmentInput, opts: { seen: string | null; replaceRole: boolean; skipClashes: boolean }): Promise<SaveResult> {
  const { today, timezone } = await schoolClock(schoolId);
  return sql.begin(async (tx) => {
    await lock(tx, schoolId);
    const error = await check(tx, schoolId, a, today);
    if (error) return { ok: false, error };
    const [same] = await tx<{ id: number }[]>`
      select id from teacher_assignments where school_id = ${schoolId} and kind = ${a.kind} and class_id is not distinct from ${a.classId} and section_id is not distinct from ${a.sectionId} and employee_id = ${a.employeeId}
        and replaces_id is not distinct from ${a.replacesId} and starts_on = ${a.startsOn} and ends_on is not distinct from ${a.endsOn} and weekdays is not distinct from ${a.weekdays}::int[] and all_sections = ${a.allSections} and teaches = ${a.teaches} and cancelled_at is null`;
    if (same) return { ok: true, id: same.id, message: "This assignment is already saved.", replayed: true };
    const p = takesLessons(a) ? await plan(tx, schoolId, { ...a, endsOn: a.endsOn! }, today, timezone) : null;
    if (p && !p.days.length) return { ok: false, error: "There are no school days in these dates. Sundays and holidays don’t count." };
    const roles = await sameRole(tx, schoolId, a, p?.days ?? []);
    if (isCoverage(a.kind) && roles.length) return { ok: false, error: `${describe(roles[0])}. End that coverage first, or choose other days.` };
    const byDay = new Map<string, { date: string; periods: number[]; clashes: number }>((p?.days ?? []).map((d) => [d, { date: d, periods: [], clashes: 0 }]));
    for (const l of p?.lessons ?? []) byDay.get(l.date)!.periods.push(l.period);
    for (const c of p?.clashes ?? []) byDay.get(c.date)!.clashes++;
    const total = (p?.lessons.length ?? 0) + (p?.clashes.length ?? 0);
    const preview: Preview = {
      key: JSON.stringify([a, roles.map((r) => r.id), p?.lessons.map((l) => [l.date, l.slot_id]), p?.clashes]),
      days: p?.days.length ?? 0, hasTimetable: total > 0, lessons: p?.lessons.length ?? 0, clashes: (p?.clashes ?? []).slice(0, 60), clashCount: p?.clashes.length ?? 0, roles: roles.map((r) => ({ id: r.id, text: describe(r) })), schedule: [...byDay.values()].slice(0, 14),
    };
    // a long plan is compared by its digest
    const [{ k }] = await tx<{ k: string }[]>`select md5(${preview.key}) as k`;
    preview.key = k;
    if (opts.seen !== k || (roles.length && !opts.replaceRole) || (preview.clashCount && !opts.skipClashes)) return { ok: false, preview, ...(opts.seen !== null && opts.seen !== k ? { error: "The details, timetable or assignments changed since the check. Look at the result below, then save." } : {}) };
    if (p && total > 0 && !p.lessons.length) return { ok: false, preview, error: "Every lesson clashes, so there is nothing left to cover. Choose another teacher or other days." };

    for (const r of roles) if (a.endsOn && (r.ends_on === null || r.ends_on > a.endsOn)) await resume(tx, r.id, addDays(a.endsOn, 1));
    for (const r of roles) await finish(tx, r.id, r.starts_on >= a.startsOn ? null : addDays(a.startsOn, -1), actorId, "Replaced by a new assignment", today);
    const [row] = await tx<{ id: number }[]>`
      insert into teacher_assignments (school_id, kind, class_id, section_id, all_sections, employee_id, replaces_id, starts_on, ends_on, weekdays, teaches, note, created_by)
      values (${schoolId}, ${a.kind}, ${a.classId}, ${a.sectionId}, ${a.allSections}, ${a.employeeId}, ${a.replacesId}, ${a.startsOn}, ${a.endsOn}, ${a.weekdays}, ${a.teaches}, ${a.note}, ${actorId}) returning id`;
    if (p) await book(tx, schoolId, row.id, p.lessons, a.note, actorId);
    const [saved] = await rows(tx, schoolId, sql`and a.id = ${row.id}`);
    const when = `${nice(saved.starts_on)}${saved.ends_on === saved.starts_on ? "" : saved.ends_on ? ` to ${nice(saved.ends_on)}` : " onwards"}${saved.weekdays ? `, ${describeDays(saved.weekdays)}` : ""}`;
    await tx`insert into notifications (user_id, title, body, link)
      select user_id, ${`${KIND_LABEL[a.kind]} assignment`}, ${`${saved.scope}, ${when}.${p ? ` ${p.lessons.length} lessons.` : ""}${a.note ? ` ${a.note}` : ""}`}, '/teacher/timetable' from employees where id = ${a.employeeId} and user_id is not null
      union all select user_id, 'Your lessons are covered', ${`${saved.teacher} takes your lessons, ${when}.`}, '/teacher/timetable' from employees where id = ${a.replacesId} and user_id is not null`;
    return { ok: true, id: row.id, message: `${saved.teacher} is ${KIND_LABEL[a.kind].toLowerCase()} for ${saved.scope}, ${when}.${p ? ` ${p.lessons.length} lessons reserved${p.clashes.length ? `, ${p.clashes.length} left as they were` : ""}.` : ""}` };
  });
}

/** A standing teacher replaced for a limited time comes back the day after. */
async function resume(tx: TransactionSql, id: number, from: string) {
  const [row] = await tx<{ id: number }[]>`
    insert into teacher_assignments (school_id, kind, class_id, section_id, all_sections, employee_id, replaces_id, starts_on, ends_on, weekdays, teaches, note, skips, created_by)
    select school_id, kind, class_id, section_id, all_sections, employee_id, replaces_id, ${from}, ends_on, weekdays, teaches, note, skips, created_by from teacher_assignments where id = ${id} returning id`;
  await tx`update cover_assignments set assignment_id = ${row.id} where assignment_id = ${id} and on_date >= ${from}`;
}

async function book(tx: TransactionSql, schoolId: number, id: number, lessons: Lesson[], note: string, actorId: number | null) {
  if (!lessons.length) return;
  await tx`insert into cover_assignments (school_id, slot_id, on_date, absent_teacher_id, cover_teacher_id, assigned_by, note, assignment_id)
    select ${schoolId}, l.slot_id, l.date, l.teacher_id, a.employee_id, ${actorId}, ${note.slice(0, 200)}, a.id
    from jsonb_to_recordset(${tx.json(lessons as never)}) as l(slot_id int, date date, teacher_id int) join teacher_assignments a on a.id = ${id} on conflict (slot_id, on_date) do nothing`;
}

/** Close an assignment on a day, or cancel it when it never began. Lessons after that day go back to their teacher. */
async function finish(tx: TransactionSql, id: number, lastDay: string | null, actorId: number | null, reason: string, today: string) {
  await tx`update teacher_assignments set ${lastDay === null ? sql`cancelled_at = now()` : sql`ends_on = ${lastDay}`}, ended_by = ${actorId}, ended_at = now(), end_reason = ${reason} where id = ${id}`;
  await tx`delete from cover_assignments where assignment_id = ${id} and on_date >= ${today} ${lastDay === null ? sql`` : sql`and on_date > ${lastDay}`}`;
}

export async function endAssignment(schoolId: number, actorId: number, id: number, lastDay: string, reason: string): Promise<{ ok: boolean; message: string }> {
  const { today } = await schoolClock(schoolId);
  return sql.begin(async (tx) => {
    await lock(tx, schoolId);
    const [r] = await rows(tx, schoolId, sql`and a.id = ${id}`);
    if (!r) return { ok: false, message: "This assignment no longer exists." };
    if (r.cancelled || (r.ends_on && r.ends_on < today)) return { ok: true, message: "This assignment has already ended." };
    if (r.starts_on > today) await finish(tx, id, null, actorId, reason, today);
    else {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(lastDay) || lastDay < addDays(today, -1) || (r.ends_on && lastDay > r.ends_on)) return { ok: false, message: "Choose a last day from yesterday up to the planned end." };
      await finish(tx, id, lastDay < r.starts_on ? null : lastDay, actorId, reason, today);
    }
    await tx`insert into notifications (user_id, title, body, link) select user_id, 'Assignment ended', ${`${KIND_LABEL[r.kind]} for ${r.scope}${r.starts_on > today || lastDay < r.starts_on ? " was cancelled" : ` ends on ${nice(lastDay)}`}.`}, '/teacher/timetable' from employees where id = ${r.employee_id} and user_id is not null`;
    return { ok: true, message: r.starts_on > today ? "Assignment cancelled." : `Assignment ends on ${nice(lastDay)}. The regular teacher is responsible after that.` };
  });
}

/** Set or clear a section's own teacher from today, as the section page does. */
export async function setSectionTeacher(schoolId: number, actorId: number, sectionId: number, employeeId: number | null) {
  const { today } = await schoolClock(schoolId);
  await sql.begin(async (tx) => {
    await lock(tx, schoolId);
    const [now] = await rows(tx, schoolId, sql`and a.kind = 'section_teacher' and a.section_id = ${sectionId} and assignment_covers(a, ${today})`);
    if ((now?.employee_id ?? null) === employeeId) return;
    if (now) await finish(tx, now.id, now.starts_on >= today ? null : addDays(today, -1), actorId, "Changed on the section page", today);
    if (!employeeId) return;
    const [next] = await tx<{ d: string }[]>`select min(starts_on)::text as d from teacher_assignments where kind = 'section_teacher' and section_id = ${sectionId} and cancelled_at is null and starts_on > ${today}`;
    await tx`insert into teacher_assignments (school_id, kind, section_id, employee_id, starts_on, ends_on, created_by) values (${schoolId}, 'section_teacher', ${sectionId}, ${employeeId}, ${today}, ${next.d ? addDays(next.d, -1) : null}, ${actorId})`;
  });
}

/** After the timetable or the holiday calendar changes, book the lessons of running assignments again from today on. */
export async function refreshCoverage(schoolId: number) {
  const { today, timezone } = await schoolClock(schoolId);
  await sql.begin(async (tx) => {
    await lock(tx, schoolId);
    const live = await rows(tx, schoolId, sql`and a.cancelled_at is null and a.ends_on >= ${today} and (a.kind in ('full_day','substitute') or a.teaches)`, sql`order by a.id`);
    for (const r of live) {
      const p = await plan(tx, schoolId, { classId: r.class_id, sectionId: r.section_id, employeeId: r.employee_id, replacesId: r.replaces_id, startsOn: r.starts_on, endsOn: r.ends_on!, weekdays: r.weekdays }, today, timezone, r.id);
      const want = p.lessons.filter((l) => !r.skips.includes(`${l.date}:${l.slot_id}`));
      await tx`delete from cover_assignments ca where ca.assignment_id = ${r.id} and ca.on_date >= ${today}
        and not exists (select 1 from jsonb_to_recordset(${tx.json(want as never)}) as l(slot_id int, date date) where l.slot_id = ca.slot_id and l.date = ca.on_date)`;
      await book(tx, schoolId, r.id, want, r.note, r.created_by);
    }
  });
}

// ── Reading ────────────────────────────────────────────────────────────
export type AssignmentView = "current" | "upcoming" | "ended";
export function listAssignments(schoolId: number, o: { today: string; view?: AssignmentView; classId?: number; sectionId?: number; employeeId?: number; limit?: number }) {
  return rows(sql, schoolId, sql`
    ${o.view === "current" ? sql`and a.cancelled_at is null and a.starts_on <= ${o.today} and (a.ends_on is null or a.ends_on >= ${o.today})` : o.view === "upcoming" ? sql`and a.cancelled_at is null and a.starts_on > ${o.today}` : o.view === "ended" ? sql`and (a.cancelled_at is not null or a.ends_on < ${o.today})` : sql``}
    ${o.classId ? sql`and (a.class_id = ${o.classId} or sc.id = ${o.classId})` : sql``}
    ${o.sectionId ? sql`and (a.section_id = ${o.sectionId} or (a.section_id is null and a.class_id = (select class_id from sections where id = ${o.sectionId})) or (a.section_id is null and a.class_id is null and exists (select 1 from timetable_slots ts where ts.section_id = ${o.sectionId} and ts.teacher_id = a.replaces_id)))` : sql``}
    ${o.employeeId ? sql`and (a.employee_id = ${o.employeeId} or a.replaces_id = ${o.employeeId})` : sql``}`, sql`order by ${o.view === "current" ? sql`a.kind in ('full_day','substitute') desc, coalesce(c.grade_level, sc.grade_level), se.name nulls first,` : sql``} a.starts_on desc, a.id desc limit ${o.limit ?? 300}`);
}

export const getAssignment = async (schoolId: number, id: number) => (await rows(sql, schoolId, sql`and a.id = ${id}`))[0] ?? null;

type Dated = AssignmentRow & { ends_on: string };
/**
 * Every planned lesson of these assignments between two days, with who takes it as things stand now. It is worked out
 * from the timetable, the calendar, leave and booked cover each time, so it can't fall behind any of them.
 */
export async function lessonsBetween(schoolId: number, list: AssignmentRow[], from: string, to: string, timezone: string): Promise<Map<number, { days: string[]; holidays: ReadonlySet<string>; periods: PeriodStatus[] }>> {
  const live = list.filter((a): a is Dated => takesLessons(a) && !a.cancelled && a.ends_on !== null && a.starts_on <= to && a.ends_on >= from);
  if (!live.length || from > to) return new Map();
  const [holidays, week, covers, away] = await Promise.all([
    holidaysIn(sql, schoolId, from, to, timezone),
    sql<(LessonSlot & { class_id: number })[]>`
      select ts.id as slot_id, se.id as section_id, se.class_id, c.name || se.name as section, coalesce(su.name, 'Lesson') as subject, ts.day_of_week as dow, ts.period, to_char(ts.starts_at, 'HH24:MI') as starts_at, ts.teacher_id, e.name as teacher
      from timetable_slots ts join sections se on se.id = ts.section_id join classes c on c.id = se.class_id left join subjects su on su.id = ts.subject_id left join employees e on e.id = ts.teacher_id
      where c.school_id = ${schoolId} and (ts.subject_id is not null or ts.teacher_id is not null)`,
    sql<CoverRow[]>`
      select ca.slot_id, c.name || se.name as section, ts.period, ca.on_date::text, ca.cover_teacher_id as cover_id, e.name as cover
      from cover_assignments ca join timetable_slots ts on ts.id = ca.slot_id join sections se on se.id = ts.section_id join classes c on c.id = se.class_id join employees e on e.id = ca.cover_teacher_id
      where ca.school_id = ${schoolId} and ca.on_date between ${from} and ${to}`,
    sql<{ k: string; reason: string }[]>`
      select d::date::text || ':' || l.employee_id as k, 'on approved leave' as reason from leave_requests l join employees e on e.id = l.employee_id
        cross join lateral generate_series(greatest(l.from_date, ${from}::date), least(l.to_date, ${to}::date), interval '1 day') d where e.school_id = ${schoolId} and l.status = 'approved' and l.from_date <= ${to} and l.to_date >= ${from}
      union select sa.on_date::text || ':' || sa.employee_id, 'marked ' || sa.status from staff_attendance sa join employees e on e.id = sa.employee_id where e.school_id = ${schoolId} and sa.on_date between ${from} and ${to} and sa.status in ('absent','leave')`,
  ]);
  const awayOn = new Map(away.map((r) => [r.k, r.reason]));
  return new Map(live.map((a) => {
    const days = assignmentDays(a.starts_on > from ? a.starts_on : from, a.ends_on < to ? a.ends_on : to, a.weekdays, holidays);
    const scope = week.filter((s) => (a.section_id ? s.section_id === a.section_id : a.class_id ? s.class_id === a.class_id : true) && (!a.replaces_id || s.teacher_id === a.replaces_id));
    return [a.id, { days, holidays, periods: lessonStatus({ teacher: { id: a.employee_id, name: a.teacher }, days, scope, week, covers, away: awayOn, skips: a.skips }) }];
  }));
}

/** From today on, how much of each assignment has a teacher. Roles without lessons and finished assignments are left out. */
export async function coverageCounts(schoolId: number, list: AssignmentRow[]): Promise<Map<number, Coverage>> {
  const { today, timezone } = await schoolClock(schoolId);
  const last = list.reduce((m, a) => (a.ends_on && a.ends_on > m ? a.ends_on : m), today);
  return new Map([...(await lessonsBetween(schoolId, list, today, last, timezone))].map(([id, l]) => [id, countCoverage(l.periods)]));
}

export type AssignedPeriod = PeriodStatus & { assignment: { id: number; employee_id: number; teacher: string; replaces_id: number | null } };
/** Planned lessons of every running assignment in a range. A lesson in two of them is listed once. */
export async function assignedPeriods(schoolId: number, from: string, to: string): Promise<AssignedPeriod[]> {
  const { timezone } = await schoolClock(schoolId);
  const list = await rows(sql, schoolId, sql`and a.cancelled_at is null and a.starts_on <= ${to} and a.ends_on >= ${from} and (a.kind in ('full_day','substitute') or a.teaches)`, sql`order by a.id`);
  const found = await lessonsBetween(schoolId, list, from, to, timezone);
  const out = new Map<string, AssignedPeriod>();
  for (const a of list) for (const p of found.get(a.id)?.periods ?? []) out.set(`${p.date}:${p.slot_id}`, { ...p, assignment: { id: a.id, employee_id: a.employee_id, teacher: a.teacher, replaces_id: a.replaces_id } });
  return [...out.values()];
}

/** Lessons an assignment really had on past days, kept after it ended. */
export const recordedLessons = (schoolId: number, id: number, from: string, to: string) => sql<{ date: string; period: number; starts_at: string; section: string; subject: string; who: string }[]>`
  select ca.on_date::text as date, ts.period, to_char(ts.starts_at, 'HH24:MI') as starts_at, c.name || se.name as section, coalesce(su.name, 'Lesson') as subject, e.name as who
  from cover_assignments ca join timetable_slots ts on ts.id = ca.slot_id join sections se on se.id = ts.section_id join classes c on c.id = se.class_id join employees e on e.id = ca.cover_teacher_id left join subjects su on su.id = ts.subject_id
  where ca.school_id = ${schoolId} and ca.assignment_id = ${id} and ca.on_date between ${from} and ${to} order by ca.on_date, ts.period`;

export type DayRow = { date: string; section_id: number; section: string; standing: string | null; responsible: string | null; temporary: boolean; covered: string | null };
/** Who is (or was) responsible for sections on each day of a range, with any cover booked per period. */
export function responsibleOn(schoolId: number, from: string, to: string, o: { classId?: number; sectionId?: number } = {}) {
  return sql<DayRow[]>`
    select d::date::text as date, se.id as section_id, c.name || se.name as section, st.name as standing, re.name as responsible, re.id is distinct from st.id as temporary,
      (select string_agg('P' || x.period || ' ' || x.name, ', ' order by x.period) from (select ts.period, e.name from cover_assignments ca join timetable_slots ts on ts.id = ca.slot_id join employees e on e.id = ca.cover_teacher_id where ts.section_id = se.id and ca.on_date = d::date) x) as covered
    from generate_series(${from}::date, ${to}::date, interval '1 day') d cross join sections se join classes c on c.id = se.class_id
    left join employees st on st.id = standing_teacher_on(se.id, d::date) left join employees re on re.id = section_teacher_on(se.id, d::date)
    where c.school_id = ${schoolId} and extract(isodow from d) < 7 ${o.classId ? sql`and c.id = ${o.classId}` : sql``} ${o.sectionId ? sql`and se.id = ${o.sectionId}` : sql``}
    order by d, c.grade_level, c.name, se.name`;
}
