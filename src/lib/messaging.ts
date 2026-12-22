import "server-only";
import { sql } from "./db";
import { todayISO } from "./format";
import type { SessionUser } from "./auth";

export type Contact = { id: number; name: string; role: string; detail: string };

/** Who a user may write to. Staff can message anyone in their school; families can message their children's teachers and the office. */
export async function contactsFor(user: SessionUser): Promise<Contact[]> {
  if (!user.schoolId) return [];
  if (user.role === "parent" || user.role === "student") {
    return sql<Contact[]>`
      with kids as (
        select s.section_id from students s left join guardians g on g.id = s.guardian_id
        where s.status = 'active' and (g.user_id = ${user.id} or s.user_id = ${user.id})
      )
      select distinct u.id, u.name, u.role::text, coalesce(string_agg(distinct sub.name, ', '), 'Class teacher') as detail
      from users u join employees e on e.user_id = u.id
      left join section_subjects ss on ss.teacher_id = e.id and ss.section_id in (select section_id from kids)
      left join subjects sub on sub.id = ss.subject_id
      left join sections se on se.id in (select section_id from kids) and e.id in (section_teacher_on(se.id, ${todayISO()}), standing_teacher_on(se.id, ${todayISO()}))
      where u.school_id = ${user.schoolId} and u.status = 'active' and (ss.id is not null or se.id is not null)
      group by u.id
      union all
      select u.id, u.name, u.role::text, case u.role when 'school_admin' then 'School office' else 'Accounts office' end
      from users u where u.school_id = ${user.schoolId} and u.status = 'active' and u.role in ('school_admin','accountant')
      order by name`;
  }
  return sql<Contact[]>`
    select u.id, u.name, u.role::text, case when u.role = 'parent' then coalesce((select string_agg(s.full_name, ', ') from guardians g join students s on s.guardian_id = g.id where g.user_id = u.id), 'Parent') else replace(u.role::text, '_', ' ') end as detail
    from users u where u.school_id = ${user.schoolId} and u.status = 'active' and u.id <> ${user.id} and u.role <> 'student'
    order by u.role = 'parent', u.name limit 400`;
}

export async function canMessage(user: SessionUser, to: number) {
  if (to === user.id) return false;
  const [prior] = await sql`select 1 from messages where sender_id = ${to} and recipient_id = ${user.id} limit 1`;
  if (prior) return true;
  return (await contactsFor(user)).some((c) => c.id === to);
}
