import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { sql } from "../db";
import { todayISO } from "../format";

export type TeacherCtx = { employeeId: number; name: string; subject: string };

export const getTeacher = cache(async (userId: number): Promise<TeacherCtx> => {
  const [t] = await sql<{ id: number; name: string; subject: string | null }[]>`
    select e.id, e.name, (select su.name from section_subjects ss join subjects su on su.id = ss.subject_id where ss.teacher_id = e.id group by su.name order by count(*) desc limit 1) as subject
    from employees e where e.user_id = ${userId}`;
  if (!t) notFound();
  return { employeeId: t.id, name: t.name, subject: t.subject ?? "Teacher" };
});

export type MySection = { id: number; label: string; class_id: number; students: number; is_class_teacher: boolean; /** Only here to cover today. */ covering: boolean; subjects: { id: number; name: string }[] };

/**
 * The only sections acts_for_section() can say yes to for these teachers: a subject there, an assignment that reaches it, or a covered lesson.
 * The function looks up several tables per section, so asking it for a whole school made this the slowest query on a busy morning.
 */
export const possibleSections = (employees: ReturnType<typeof sql>, on: string) => sql`(
  select ss.section_id from section_subjects ss where ss.teacher_id in (${employees})
  union select x.id from teacher_assignments a join classes xc on xc.school_id = a.school_id join sections x on x.class_id = xc.id
    where a.employee_id in (${employees}) and (a.section_id is null or a.section_id = x.id) and (a.class_id is null or a.class_id = xc.id)
  union select ts.section_id from cover_assignments ca join timetable_slots ts on ts.id = ca.slot_id where ca.cover_teacher_id in (${employees}) and ca.on_date = ${on})`;

export async function mySections(schoolId: number, employeeId: number): Promise<MySection[]> {
  const today = todayISO();
  const rows = await sql<{ id: number; label: string; class_id: number; students: number; is_class_teacher: boolean; covering: boolean; subjects: { id: number; name: string }[] | null }[]>`
    with possible as materialized ${possibleSections(sql`${employeeId}::int`, today)}, mine as materialized (select p.section_id from possible p where acts_for_section(${employeeId}, p.section_id, ${today}))
    select se.id, c.name || se.name as label, c.id as class_id,
      (select count(*) from students s where s.section_id = se.id and s.status = 'active')::int as students,
      coalesce(${employeeId} in (section_teacher_on(se.id, ${today}), standing_teacher_on(se.id, ${today})), false) as is_class_teacher,
      not teaches_section(${employeeId}, se.id, ${today}) as covering,
      (select json_agg(json_build_object('id', su.id, 'name', su.name) order by su.name) from section_subjects ss join subjects su on su.id = ss.subject_id where ss.section_id = se.id and ss.teacher_id = ${employeeId}) as subjects
    from mine join sections se on se.id = mine.section_id join classes c on c.id = se.class_id
    where c.school_id = ${schoolId}
    order by c.grade_level, se.name`;
  return rows.map((r) => ({ ...r, subjects: r.subjects ?? [] }));
}

export type HomeworkRow = { id: number; title: string; section_id: number; section: string; subject: string; due_on: string; max_points: number; students: number; submitted: number; to_mark: number; graded: number; created_at: string };

export async function myHomework(employeeId: number, opts: { id?: number } = {}) {
  return sql<HomeworkRow[]>`
    select h.id, h.title, h.section_id, c.name || se.name as section, su.name as subject, h.due_on::text, h.max_points, h.created_at::text,
      (select count(*) from students s where s.section_id = h.section_id and s.status = 'active')::int as students,
      (select count(*) from homework_submissions x where x.homework_id = h.id)::int as submitted,
      (select count(*) from homework_submissions x where x.homework_id = h.id and x.status in ('submitted','late'))::int as to_mark,
      (select count(*) from homework_submissions x where x.homework_id = h.id and x.status in ('graded','returned'))::int as graded
    from homework h join sections se on se.id = h.section_id join classes c on c.id = se.class_id join subjects su on su.id = h.subject_id
    where h.teacher_id = ${employeeId} ${opts.id ? sql`and h.id = ${opts.id}` : sql``}
    order by h.due_on desc, h.id desc`;
}
