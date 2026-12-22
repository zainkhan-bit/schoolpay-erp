import "server-only";
import { sql } from "../db";

export const DAY_NAMES = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const PERIODS: [string, string][] = [["08:00", "08:40"], ["08:40", "09:20"], ["09:20", "10:00"], ["10:20", "11:00"], ["11:00", "11:40"], ["11:40", "12:20"], ["12:30", "13:10"]];

export type Slot = {
  id: number; day: number; period: number; starts_at: string; ends_at: string;
  section_id: number; section: string; subject_id: number | null; subject: string | null; code: string | null;
  teacher_id: number | null; teacher: string | null; room: string;
  teacher_clash: boolean; room_clash: boolean;
};

const base = (schoolId: number) => sql`
  select ts.id, ts.day_of_week as day, ts.period, to_char(ts.starts_at, 'HH24:MI') as starts_at, to_char(ts.ends_at, 'HH24:MI') as ends_at,
    se.id as section_id, c.name || se.name as section, su.id as subject_id, su.name as subject, su.code, e.id as teacher_id, e.name as teacher, ts.room,
    exists (select 1 from timetable_slots t2 where t2.id <> ts.id and t2.teacher_id = ts.teacher_id and t2.day_of_week = ts.day_of_week and t2.period = ts.period) as teacher_clash,
    exists (select 1 from timetable_slots t3 where t3.id <> ts.id and t3.room = ts.room and ts.room <> '' and t3.day_of_week = ts.day_of_week and t3.period = ts.period
      and t3.section_id in (select s2.id from sections s2 join classes c2 on c2.id = s2.class_id where c2.school_id = ${schoolId})) as room_clash
  from timetable_slots ts join sections se on se.id = ts.section_id join classes c on c.id = se.class_id
  left join subjects su on su.id = ts.subject_id left join employees e on e.id = ts.teacher_id
  where c.school_id = ${schoolId}`;

export async function getSectionWeek(schoolId: number, sectionId: number) {
  return sql<Slot[]>`${base(schoolId)} and ts.section_id = ${sectionId} order by ts.day_of_week, ts.period`;
}
export async function getTeacherWeek(schoolId: number, teacherId: number) {
  return sql<Slot[]>`${base(schoolId)} and ts.teacher_id = ${teacherId} order by ts.day_of_week, ts.period`;
}
export async function getRoomWeek(schoolId: number, room: string) {
  return sql<Slot[]>`${base(schoolId)} and ts.room = ${room} order by ts.day_of_week, ts.period`;
}

export async function getTimetableStats(schoolId: number) {
  const [k] = await sql<{ periods: number; sections: number; teachers: number; unallocated: number; room_conflicts: number; teacher_conflicts: number; published_at: string | null }[]>`
    with s as (select ts.* from timetable_slots ts join sections se on se.id = ts.section_id join classes c on c.id = se.class_id where c.school_id = ${schoolId})
    select (select count(*) from s)::int as periods,
      (select count(distinct section_id) from s)::int as sections,
      (select count(distinct teacher_id) from s)::int as teachers,
      (select count(*) from section_subjects ss join sections se on se.id = ss.section_id join classes c on c.id = se.class_id where c.school_id = ${schoolId} and ss.teacher_id is null)::int as unallocated,
      (select count(*) from (select 1 from s where room <> '' group by day_of_week, period, room having count(*) > 1) x)::int as room_conflicts,
      (select count(*) from (select 1 from s where teacher_id is not null group by day_of_week, period, teacher_id having count(*) > 1) x)::int as teacher_conflicts,
      (select value->>'at' from school_settings where school_id = ${schoolId} and key = 'timetable_published') as published_at`;
  return k;
}

export async function listRooms(schoolId: number) {
  const r = await sql<{ room: string }[]>`
    select distinct ts.room from timetable_slots ts join sections se on se.id = ts.section_id join classes c on c.id = se.class_id
    where c.school_id = ${schoolId} and ts.room <> '' order by ts.room`;
  return r.map((x) => x.room);
}

export type CoverRow = { slot_id: number; starts_at: string; period: number; section: string; subject: string; teacher: string; cover: string | null };

/** Today's periods whose teacher is away, with any cover already arranged. */
export async function getTodayCover(schoolId: number) {
  return sql<CoverRow[]>`
    select ts.id as slot_id, to_char(ts.starts_at, 'HH24:MI') as starts_at, ts.period, c.name || se.name as section, su.name as subject, e.name as teacher, ce.name as cover
    from timetable_slots ts join sections se on se.id = ts.section_id join classes c on c.id = se.class_id
    join subjects su on su.id = ts.subject_id join employees e on e.id = ts.teacher_id
    left join cover_assignments ca on ca.slot_id = ts.id and ca.on_date = current_date left join employees ce on ce.id = ca.cover_teacher_id
    where c.school_id = ${schoolId} and ts.day_of_week = extract(isodow from current_date)
      and (e.status = 'on_leave' or exists (select 1 from staff_attendance sa where sa.employee_id = e.id and sa.on_date = current_date and sa.status in ('absent','leave')))
    order by ts.period, c.grade_level, se.name`;
}

/** Teachers free in a given day/period (no slot, no cover that period today). */
export async function freeTeachers(schoolId: number, day: number, period: number) {
  return sql<{ id: number; name: string; department: string; load: number }[]>`
    select e.id, e.name, e.department, (select count(*) from timetable_slots t where t.teacher_id = e.id and t.day_of_week = ${day})::int as load
    from employees e where e.school_id = ${schoolId} and e.status = 'active'
      and exists (select 1 from section_subjects ss where ss.teacher_id = e.id)
      and not exists (select 1 from timetable_slots t where t.teacher_id = e.id and t.day_of_week = ${day} and t.period = ${period})
      and not exists (select 1 from staff_attendance sa where sa.employee_id = e.id and sa.on_date = current_date and sa.status in ('absent','leave'))
      and not exists (select 1 from cover_assignments ca join timetable_slots t2 on t2.id = ca.slot_id where ca.cover_teacher_id = e.id and ca.on_date = current_date and t2.period = ${period})
    order by load, e.name`;
}

export type WeekCover = { day: number; period: number; section: string; subject: string; cover: string; regular: string | null; /** Taken by the teacher whose timetable is shown. */ mine: boolean };
/** Cover booked in the week that starts on `monday`, for a section's or a teacher's timetable. */
export async function getWeekCover(schoolId: number, monday: string, who: { sectionId: number } | { teacherId: number }) {
  const teacher = "teacherId" in who ? who.teacherId : 0;
  return sql<WeekCover[]>`
    select ts.day_of_week as day, ts.period, c.name || se.name as section, coalesce(su.name, 'Lesson') as subject, ce.name as cover, re.name as regular, ca.cover_teacher_id = ${teacher} as mine
    from cover_assignments ca join timetable_slots ts on ts.id = ca.slot_id join sections se on se.id = ts.section_id join classes c on c.id = se.class_id
    join employees ce on ce.id = ca.cover_teacher_id left join employees re on re.id = ts.teacher_id left join subjects su on su.id = ts.subject_id
    where ca.school_id = ${schoolId} and ca.on_date between ${monday}::date and ${monday}::date + 5 and ca.cover_teacher_id is distinct from ts.teacher_id
      and ${"teacherId" in who ? sql`(ca.cover_teacher_id = ${teacher} or ts.teacher_id = ${teacher})` : sql`ts.section_id = ${who.sectionId}`}
    order by mine, ts.day_of_week, ts.period`;
}
