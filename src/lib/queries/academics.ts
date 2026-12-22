import "server-only";
import { sql } from "../db";
import { todayISO } from "../format";

export async function getAcademicsOverview(schoolId: number) {
  const [k] = await sql<{ classes: number; sections: number; subjects: number; core: number; allocations: number; unallocated: number; avg_students: number }[]>`
    select
      (select count(*) from classes where school_id = ${schoolId})::int as classes,
      (select count(*) from sections se join classes c on c.id = se.class_id where c.school_id = ${schoolId})::int as sections,
      (select count(*) from subjects where school_id = ${schoolId})::int as subjects,
      (select count(*) from subjects where school_id = ${schoolId} and difficulty = 'heavy')::int as core,
      (select count(*) from section_subjects ss join sections se on se.id = ss.section_id join classes c on c.id = se.class_id where c.school_id = ${schoolId})::int as allocations,
      (select count(*) from section_subjects ss join sections se on se.id = ss.section_id join classes c on c.id = se.class_id where c.school_id = ${schoolId} and ss.teacher_id is null)::int as unallocated,
      (select round(avg(n))::int from (select count(*) n from students s join sections se on se.id = s.section_id join classes c on c.id = se.class_id where c.school_id = ${schoolId} and s.status = 'active' group by se.id) x) as avg_students`;
  const conflicts = await getTimetableConflicts(schoolId);
  const sections = await sql<{ id: number; label: string; room: string; capacity: number; students: number; class_teacher: string | null; unallocated: number }[]>`
    select se.id, c.name || se.name as label, se.room, se.capacity, e.name as class_teacher,
      (select count(*) from students s where s.section_id = se.id and s.status = 'active')::int as students,
      (select count(*) from section_subjects ss where ss.section_id = se.id and ss.teacher_id is null)::int as unallocated
    from sections se join classes c on c.id = se.class_id left join employees e on e.id = standing_teacher_on(se.id, ${todayISO()})
    where c.school_id = ${schoolId} order by c.grade_level, se.name`;
  return { k, conflicts, sections };
}

export type Conflict = { kind: "teacher" | "room"; day: number; period: number; who: string; sections: string };

/** Teacher or room booked in two sections at the same day/period. */
export async function getTimetableConflicts(schoolId: number) {
  const teacher = await sql<Conflict[]>`
    select 'teacher' as kind, ts.day_of_week as day, ts.period, e.name as who, string_agg(c.name || se.name, ', ' order by se.id) as sections
    from timetable_slots ts join sections se on se.id = ts.section_id join classes c on c.id = se.class_id join employees e on e.id = ts.teacher_id
    where c.school_id = ${schoolId}
    group by ts.day_of_week, ts.period, e.id, e.name having count(*) > 1
    order by ts.day_of_week, ts.period limit 100`;
  const room = await sql<Conflict[]>`
    select 'room' as kind, ts.day_of_week as day, ts.period, ts.room as who, string_agg(c.name || se.name, ', ' order by se.id) as sections
    from timetable_slots ts join sections se on se.id = ts.section_id join classes c on c.id = se.class_id
    where c.school_id = ${schoolId} and ts.room <> ''
    group by ts.day_of_week, ts.period, ts.room having count(*) > 1
    order by ts.day_of_week, ts.period limit 100`;
  return [...teacher, ...room];
}

export async function listTeachers(schoolId: number) {
  return sql<{ id: number; name: string; department: string }[]>`
    select id, name, department from employees where school_id = ${schoolId} and status <> 'resigned'
      and (designation ilike '%teacher%' or designation ilike 'head of%') order by name`;
}
