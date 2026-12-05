"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { safePath } from "@/lib/safe-path";

/** Assign the least-busy free, present teacher to cover a period today. */
export async function assignCover(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const slotId = Number(form.get("slot_id"));
  const [slot] = await sql<{ id: number; day_of_week: number; period: number; teacher_id: number }[]>`
    select ts.id, ts.day_of_week, ts.period, ts.teacher_id from timetable_slots ts
    join sections se on se.id = ts.section_id join classes c on c.id = se.class_id
    where ts.id = ${slotId} and c.school_id = ${user.schoolId}`;
  if (!slot) return;
  const [cover] = await sql<{ id: number }[]>`
    select e.id from employees e
    join staff_attendance sa on sa.employee_id = e.id and sa.on_date = current_date and sa.status in ('present','late')
    where e.school_id = ${user.schoolId} and e.id <> ${slot.teacher_id} and e.status = 'active'
      and exists (select 1 from section_subjects ss where ss.teacher_id = e.id)
      and not exists (select 1 from timetable_slots t2 where t2.teacher_id = e.id and t2.day_of_week = ${slot.day_of_week} and t2.period = ${slot.period})
      and not exists (select 1 from cover_assignments ca join timetable_slots t3 on t3.id = ca.slot_id
                      where ca.cover_teacher_id = e.id and ca.on_date = current_date and t3.period = ${slot.period})
    order by (select count(*) from timetable_slots t4 where t4.teacher_id = e.id and t4.day_of_week = ${slot.day_of_week}), e.id
    limit 1`;
  if (!cover) return;
  await sql`
    insert into cover_assignments (school_id, slot_id, on_date, absent_teacher_id, cover_teacher_id)
    values (${user.schoolId}, ${slot.id}, current_date, ${slot.teacher_id}, ${cover.id})
    on conflict (slot_id, on_date) do nothing`;
  await audit(user, "timetable.cover_assigned", "timetable_slot", slot.id, { cover_teacher_id: cover.id });
  revalidatePath("/admin");
  revalidatePath("/admin/timetable");
}

/** Send fee reminders to every family with a past-due balance. */
export async function sendFeeReminders(form: FormData) {
  const user = await requireSchoolUser(["school_admin", "accountant"]);
  const rows = await sql<{ user_id: number }[]>`
    insert into notifications (user_id, title, body, link)
    select distinct g.user_id, 'Fee reminder', 'A past-due fee balance is waiting on your account.', '/parent/fees'
    from invoices i join students s on s.id = i.student_id join guardians g on g.id = s.guardian_id
    where i.school_id = ${user.schoolId} and i.status in ('overdue','partial') and i.due_on < date_trunc('month', current_date)
      and g.user_id is not null
    returning user_id`;
  const [{ families }] = await sql<{ families: number }[]>`
    select count(distinct s.guardian_id)::int as families from invoices i join students s on s.id = i.student_id
    where i.school_id = ${user.schoolId} and i.status in ('overdue','partial') and i.due_on < date_trunc('month', current_date)`;
  await audit(user, "fees.reminders_sent", "invoice", "", { families, portal_notifications: rows.length });
  revalidatePath("/admin");
  redirect(`${safePath(form.get("back"), "/admin")}?reminders=${families}`);
}
