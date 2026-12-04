import "server-only";
import { sql } from "../db";

/** Teachers are employees who teach at least one section subject. */
const teacherIdsSql = (schoolId: number) => sql`
  select distinct ss.teacher_id from section_subjects ss
  join sections se on se.id = ss.section_id join classes c on c.id = se.class_id
  where c.school_id = ${schoolId} and ss.teacher_id is not null`;

export async function getCommandCenter(schoolId: number) {
  const [k] = await sql<
    {
      students: number; sections: number; new_students: number;
      present_today: number; absent_today: number; marked_today: number;
      teachers: number; teachers_present: number;
      billed: number; collected: number;
      outstanding_all: number; overdue_accounts: number; past_due: number; past_due_families: number;
      admissions_pending: number; admissions_ready: number;
      docs_draft: number; leave_pending: number;
    }[]
  >`
    with t as (${teacherIdsSql(schoolId)})
    select
      (select count(*) from students where school_id = ${schoolId} and status = 'active')::int as students,
      (select count(*) from sections se join classes c on c.id = se.class_id where c.school_id = ${schoolId})::int as sections,
      (select count(*) from students where school_id = ${schoolId} and joined_on >= date_trunc('month', current_date))::int as new_students,
      (select count(*) from attendance where school_id = ${schoolId} and on_date = current_date and status in ('present','late'))::int as present_today,
      (select count(*) from attendance where school_id = ${schoolId} and on_date = current_date and status = 'absent')::int as absent_today,
      (select count(*) from attendance where school_id = ${schoolId} and on_date = current_date)::int as marked_today,
      (select count(*) from t)::int as teachers,
      (select count(*) from staff_attendance sa where sa.on_date = current_date and sa.status in ('present','late') and sa.employee_id in (select teacher_id from t))::int as teachers_present,
      (select coalesce(sum(amount - discount), 0) from invoices where school_id = ${schoolId} and issued_on >= date_trunc('month', current_date) and status <> 'void') as billed,
      (select coalesce(sum(paid), 0) from invoices where school_id = ${schoolId} and issued_on >= date_trunc('month', current_date) and status <> 'void') as collected,
      (select coalesce(sum(amount - discount + fine - paid), 0) from invoices where school_id = ${schoolId} and status in ('unpaid','partial','overdue')) as outstanding_all,
      (select count(distinct student_id) from invoices where school_id = ${schoolId} and status = 'overdue')::int as overdue_accounts,
      (select coalesce(sum(amount - discount + fine - paid), 0) from invoices where school_id = ${schoolId} and status in ('overdue','partial') and due_on < date_trunc('month', current_date)) as past_due,
      (select count(distinct s.guardian_id) from invoices i join students s on s.id = i.student_id where i.school_id = ${schoolId} and i.status in ('overdue','partial') and i.due_on < date_trunc('month', current_date))::int as past_due_families,
      (select count(*) from applications where school_id = ${schoolId} and status in ('submitted','under_review'))::int as admissions_pending,
      (select count(*) from applications a where school_id = ${schoolId} and status in ('submitted','under_review')
         and not exists (select 1 from application_checks c where c.application_id = a.id and not c.done)
         and exists (select 1 from application_checks c where c.application_id = a.id))::int as admissions_ready,
      (select count(*) from documents where school_id = ${schoolId} and status = 'draft')::int as docs_draft,
      (select count(*) from leave_requests where school_id = ${schoolId} and status = 'pending')::int as leave_pending`;

  const trend = await sql<{ on_date: Date; pct: number }[]>`
    select on_date, round(100.0 * count(*) filter (where status in ('present','late')) / nullif(count(*), 0), 1)::float as pct
    from attendance where school_id = ${schoolId} and on_date > current_date - 14
    group by on_date order by on_date desc limit 5`;

  const schedule = await sql<{ id: number; title: string; owner: string; starts_at: Date }[]>`
    select id, title, owner, starts_at from calendar_events
    where school_id = ${schoolId} and starts_at::date = current_date order by starts_at`;

  const uncovered = await getUncoveredPeriods(schoolId);
  return { k, trend: trend.reverse(), schedule, uncovered };
}

export type UncoveredPeriod = {
  slot_id: number; starts_at: string; section: string; subject: string; teacher: string; teacher_id: number;
};

/** Today's timetable periods whose teacher is absent or on leave and that have no cover yet. */
export async function getUncoveredPeriods(schoolId: number) {
  return sql<UncoveredPeriod[]>`
    select ts.id as slot_id, to_char(ts.starts_at, 'HH24:MI') as starts_at,
      c.name || se.name as section, sub.name as subject, e.name as teacher, e.id as teacher_id
    from timetable_slots ts
    join sections se on se.id = ts.section_id
    join classes c on c.id = se.class_id
    join subjects sub on sub.id = ts.subject_id
    join employees e on e.id = ts.teacher_id
    where c.school_id = ${schoolId}
      and ts.day_of_week = extract(isodow from current_date)
      and (e.status = 'on_leave' or exists (
        select 1 from staff_attendance sa where sa.employee_id = e.id and sa.on_date = current_date and sa.status in ('absent','leave')))
      and not exists (select 1 from cover_assignments ca where ca.slot_id = ts.id and ca.on_date = current_date)
    order by ts.starts_at, c.grade_level, se.name
    limit 50`;
}
