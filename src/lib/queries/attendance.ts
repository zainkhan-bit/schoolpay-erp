import "server-only";
import { sql } from "../db";
import { onRollOn, sectionOn } from "../school-filters";

export async function getSectionInfo(schoolId: number, sectionId: number, onDate: string) {
  const [s] = await sql<{ id: number; label: string; class_teacher: string | null; regular_teacher: string | null; students: number }[]>`
    select se.id, c.name || se.name as label, e.name as class_teacher, r.name as regular_teacher,
      (select count(*) from students s where s.section_id = se.id and s.status = 'active')::int as students
    from sections se join classes c on c.id = se.class_id left join employees e on e.id = section_teacher_on(se.id, ${onDate})
    left join employees r on r.id = standing_teacher_on(se.id, ${onDate})
    where se.id = ${sectionId} and c.school_id = ${schoolId}`;
  return s ?? null;
}

export type RegisterRow = { student_id: number; roll_no: number | null; full_name: string; admission_no: string; status: string | null; marked_at: Date | null; source: string | null; note: string };

export async function getRegister(sectionId: number, onDate: string) {
  return sql<RegisterRow[]>`
    select s.id as student_id, s.roll_no, s.full_name, s.admission_no, a.status, a.marked_at, a.source, coalesce(a.note, '') as note
    from students s left join attendance a on a.student_id = s.id and a.on_date = ${onDate}
    where ${onRollOn(sectionId, onDate)}
    order by s.roll_no nulls last, s.full_name`;
}

export async function getSchoolAttendancePct(schoolId: number, onDate: string) {
  const [r] = await sql<{ pct: number | null }[]>`
    select round(100.0 * count(*) filter (where status in ('present','late')) / nullif(count(*), 0), 1)::float as pct
    from attendance where school_id = ${schoolId} and on_date = ${onDate}`;
  return r.pct;
}

export async function getSectionsOverview(schoolId: number, onDate: string) {
  return sql<{ id: number; label: string; class_teacher: string | null; students: number; marked: number; present: number; absent: number }[]>`
    with roll as materialized (
      select ${sectionOn(sql`s.id`, sql`${onDate}::date`, sql`s.section_id`)} as section_id, a.status from students s
      left join attendance a on a.student_id = s.id and a.on_date = ${onDate}
      where s.school_id = ${schoolId} and s.status = 'active'),
    counts as materialized (
      select section_id, count(*)::int as students, count(status)::int as marked, count(*) filter (where status in ('present','late'))::int as present,
        count(*) filter (where status = 'absent')::int as absent from roll group by section_id),
    -- The teacher is looked up once per section, before the counts are joined.
    own as materialized (
      select se.id, c.name || se.name as label, c.grade_level, se.name, section_teacher_on(se.id, ${onDate}) as teacher_id
      from sections se join classes c on c.id = se.class_id where c.school_id = ${schoolId})
    select o.id, o.label, e.name as class_teacher, coalesce(n.students, 0) as students, coalesce(n.marked, 0) as marked, coalesce(n.present, 0) as present, coalesce(n.absent, 0) as absent
    from own o left join employees e on e.id = o.teacher_id left join counts n on n.section_id = o.id
    order by o.grade_level, o.name`;
}

export async function getMonthlyAttendance(studentId: number, months = 1) {
  return sql<{ on_date: Date; status: string }[]>`
    select on_date, status from attendance where student_id = ${studentId} and on_date >= (date_trunc('month', current_date) - make_interval(months => ${months - 1}))::date order by on_date`;
}
