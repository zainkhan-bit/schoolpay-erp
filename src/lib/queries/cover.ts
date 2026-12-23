import "server-only";
import { assignedPeriods } from "../assignments";
import { sql } from "../db";
import { isoDow, suggestFor, weekBounds, type CoverPeriod, type CoverTeacher, type Suggestion } from "../cover-core";

export type AbsentTeacher = { id: number; name: string; reason: string };
export type PlanPeriod = CoverPeriod & {
  startsAt: string;
  section: string;
  subject: string;
  absentName: string | null;
  /** Whose booking is in the way: they are away or needed elsewhere. */
  bookedId: number | null;
  /** The teacher assignment this lesson belongs to, and why it has nobody. */
  assignment: { id: number; employeeId: number; teacher: string; reason: string } | null;
  coverName: string | null;
  note: string;
  suggestions: Suggestion[];
};

/** A school day's cover picture: who is away, their lessons, who covers them and who could. */
export async function loadCoverPlan(schoolId: number, day: string) {
  const dow = isoDow(day);
  const [week0, week1] = weekBounds(day);
  // Read before everything else: a booking made while the plan is put together must not pass for the one the plan was made from.
  const booked = new Map((await sql<{ slot_id: number; cover_teacher_id: number | null }[]>`select slot_id, cover_teacher_id from cover_assignments where school_id = ${schoolId} and on_date = ${day}::date`).map((r) => [r.slot_id, r.cover_teacher_id]));
  const [holidayRows, assigned, absentRows] = await Promise.all([
    sql<{ title: string }[]>`
      select title from calendar_events where school_id = ${schoolId} and kind = 'holiday'
        and ${day}::date between (starts_at at time zone 'Asia/Karachi')::date and (coalesce(ends_at, starts_at) at time zone 'Asia/Karachi')::date
      limit 1`,
    assignedPeriods(schoolId, day, day),
    sql<AbsentTeacher[]>`
      select e.id, e.name,
        coalesce(min(lr.kind) || ' leave', case when bool_or(sa.status = 'leave') then 'on leave' when bool_or(sa.status = 'absent') then 'marked absent' end, 'on leave') as reason
      from employees e
      left join staff_attendance sa on sa.employee_id = e.id and sa.on_date = ${day}::date and sa.status in ('absent','leave')
      left join leave_requests lr on lr.employee_id = e.id and lr.status = 'approved' and ${day}::date between lr.from_date and lr.to_date
      where e.school_id = ${schoolId} and e.status <> 'resigned'
        and (sa.id is not null or lr.id is not null or e.status = 'on_leave')
        and exists (select 1 from timetable_slots ts where ts.teacher_id = e.id)
      group by e.id, e.name order by e.name`,
  ]);
  const holiday = holidayRows[0]?.title ?? null;
  // lessons an assignment's own teacher takes need nothing; the others belong with the day's cover
  const extra = new Map(assigned.filter((p) => p.status !== "assigned").map((p) => [p.slot_id, p]));
  if (dow === 7 || holiday || (!absentRows.length && !extra.size)) return { day, dow, holiday, absent: absentRows, periods: [] as PlanPeriod[], teachers: [] as CoverTeacher[] };

  const absentIds = absentRows.map((a) => a.id);
  const [slots, pool, busyRows] = await Promise.all([
    sql<{ slot_id: number; period: number; starts_at: string; subject_id: number | null; subject: string; section: string; teacher_id: number | null; teacher: string | null; cover_id: number | null; cover: string | null; note: string | null }[]>`
      select ts.id as slot_id, ts.period, to_char(ts.starts_at, 'HH24:MI') as starts_at, ts.subject_id, coalesce(sub.name, 'Lesson') as subject,
        c.name || ' ' || se.name as section, ts.teacher_id, e.name as teacher, ca.cover_teacher_id as cover_id, ce.name as cover, ca.note
      from timetable_slots ts
      join sections se on se.id = ts.section_id join classes c on c.id = se.class_id
      left join employees e on e.id = ts.teacher_id
      left join subjects sub on sub.id = ts.subject_id
      left join cover_assignments ca on ca.slot_id = ts.id and ca.on_date = ${day}::date
      left join employees ce on ce.id = ca.cover_teacher_id
      where c.school_id = ${schoolId} and ts.day_of_week = ${dow} and (ts.teacher_id = any(${absentIds}::int[]) or ts.id = any(${[...extra.keys()]}::int[]))
      order by ts.period, c.grade_level, se.name`,
    sql<{ id: number; name: string; subjects: number[]; covers_week: number }[]>`
      select e.id, e.name,
        coalesce((select array_agg(distinct ss.subject_id) from section_subjects ss where ss.teacher_id = e.id), '{}') as subjects,
        (select count(*)::int from cover_assignments ca where ca.cover_teacher_id = e.id and ca.on_date between ${week0}::date and ${week1}::date) as covers_week
      from employees e
      where e.school_id = ${schoolId} and e.status = 'active'
        and (exists (select 1 from timetable_slots t where t.teacher_id = e.id) or exists (select 1 from section_subjects ss where ss.teacher_id = e.id) or exists (select 1 from teacher_assignments a where a.employee_id = e.id))`,
    sql<{ teacher_id: number; period: number }[]>`
      select ts.teacher_id, ts.period from timetable_slots ts join sections se on se.id = ts.section_id join classes c on c.id = se.class_id
      where c.school_id = ${schoolId} and ts.day_of_week = ${dow} and ts.teacher_id is not null
      union all
      select ca.cover_teacher_id, ts.period from cover_assignments ca join timetable_slots ts on ts.id = ca.slot_id
      where ca.school_id = ${schoolId} and ca.on_date = ${day}::date and ca.cover_teacher_id is not null`,
  ]);
  const busy = new Map<number, number[]>();
  for (const b of busyRows) busy.set(b.teacher_id, [...(busy.get(b.teacher_id) ?? []), b.period]);
  const teachers: CoverTeacher[] = pool.map((t) => ({ id: t.id, name: t.name, subjects: t.subjects.map(Number), busy: busy.get(t.id) ?? [], coversThisWeek: t.covers_week }));
  const absent = new Set(absentIds);
  const periods: PlanPeriod[] = slots.map((s) => {
    const a = extra.get(s.slot_id);
    // cover booked for someone who is away, or needed elsewhere, doesn't count
    const coverId = s.cover_id && !absent.has(s.cover_id) && a?.status !== "open" ? s.cover_id : null;
    const p: CoverPeriod = { slotId: s.slot_id, period: s.period, subjectId: s.subject_id, absentTeacherId: s.teacher_id, coverTeacherId: coverId };
    const suggestions = coverId ? [] : suggestFor(p, teachers, absent);
    // the lesson's own teacher can keep it when they are in school, not stood in for, and not covering another class then
    const regular = !coverId && a && s.teacher_id !== a.assignment.replaces_id && !absent.has(s.teacher_id ?? 0) && teachers.find((t) => t.id === s.teacher_id);
    if (regular && regular.busy.filter((n) => n === s.period).length === 1 && !suggestions.some((x) => x.id === regular.id)) suggestions.unshift({ id: regular.id, name: regular.name, sameSubject: true, regular: true, periodsToday: regular.busy.length, coversThisWeek: regular.coversThisWeek });
    return { ...p, startsAt: s.starts_at, section: s.section, subject: s.subject, absentName: s.teacher, bookedId: booked.get(s.slot_id) ?? null, coverName: coverId ? s.cover : null, note: s.note ?? "", suggestions,
      assignment: a ? { id: a.assignment.id, employeeId: a.assignment.employee_id, teacher: a.assignment.teacher, reason: a.reason } : null };
  });
  return { day, dow, holiday, absent: absentRows, periods, teachers };
}

/** Cover lessons a teacher has been given from today on. */
export async function myCoverLessons(employeeId: number, days = 7) {
  return sql<{ on_date: string; period: number; starts_at: string; section: string; subject: string; absent: string | null; note: string }[]>`
    select ca.on_date::text, ts.period, to_char(ts.starts_at, 'HH24:MI') as starts_at, c.name || ' ' || se.name as section,
      coalesce(sub.name, 'Lesson') as subject, ae.name as absent, ca.note
    from cover_assignments ca
    join timetable_slots ts on ts.id = ca.slot_id join sections se on se.id = ts.section_id join classes c on c.id = se.class_id
    left join subjects sub on sub.id = ts.subject_id left join employees ae on ae.id = ca.absent_teacher_id
    where ca.cover_teacher_id = ${employeeId} and ca.on_date between current_date and current_date + ${days}::int
    order by ca.on_date, ts.period`;
}
