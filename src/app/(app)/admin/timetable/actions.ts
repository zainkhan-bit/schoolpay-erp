"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit, requireSchoolUser } from "@/lib/auth";
import { refreshCoverage } from "@/lib/assignments";
import { sql } from "@/lib/db";

async function ownedSlot(schoolId: number, slotId: number) {
  const [slot] = await sql<{ id: number; section_id: number; day_of_week: number; period: number; teacher_id: number | null }[]>`
    select ts.id, ts.section_id, ts.day_of_week, ts.period, ts.teacher_id from timetable_slots ts join sections se on se.id = ts.section_id join classes c on c.id = se.class_id
    where ts.id = ${slotId} and c.school_id = ${schoolId}`;
  return slot;
}

/** Edit one period. Refuses a teacher or room that is already booked at that time unless "allow clash" is ticked. */
export async function updateSlot(slotId: number, back: string, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const slot = await ownedSlot(user.schoolId, slotId);
  if (!slot) redirect(back);
  const subjectId = Number(form.get("subject_id")) || null;
  const teacherId = Number(form.get("teacher_id")) || null;
  const room = String(form.get("room") ?? "").trim();
  const force = form.get("force") === "on";
  const sep = back.includes("?") ? "&" : "?";
  // Subject and teacher ids come from the form: they must be this school's.
  if (teacherId && !(await sql`select 1 from employees where id = ${teacherId} and school_id = ${user.schoolId}`).length) redirect(back);
  if (subjectId && !(await sql`select 1 from subjects where id = ${subjectId} and school_id = ${user.schoolId}`).length) redirect(back);
  if (!force) {
    const [t] = teacherId ? await sql<{ section: string }[]>`
      select c.name || se.name as section from timetable_slots ts join sections se on se.id = ts.section_id join classes c on c.id = se.class_id
      where ts.teacher_id = ${teacherId} and ts.day_of_week = ${slot.day_of_week} and ts.period = ${slot.period} and ts.id <> ${slot.id} limit 1` : [];
    if (t) redirect(`${back}${sep}edit=${slot.id}&clash=${encodeURIComponent(`Teacher already teaches ${t.section} in this period.`)}`);
    const [r] = room ? await sql<{ section: string }[]>`
      select c.name || se.name as section from timetable_slots ts join sections se on se.id = ts.section_id join classes c on c.id = se.class_id
      where c.school_id = ${user.schoolId} and ts.room = ${room} and ts.day_of_week = ${slot.day_of_week} and ts.period = ${slot.period} and ts.id <> ${slot.id} limit 1` : [];
    if (r) redirect(`${back}${sep}edit=${slot.id}&clash=${encodeURIComponent(`Room ${room} is used by ${r.section} in this period.`)}`);
  }
  await sql`update timetable_slots set subject_id = ${subjectId}, teacher_id = ${teacherId}, room = ${room} where id = ${slot.id}`;
  await refreshCoverage(user.schoolId);
  await audit(user, "timetable.slot_updated", "timetable_slot", slot.id, { subjectId, teacherId, room, force });
  revalidatePath("/admin/timetable");
  redirect(`${back}${sep}saved=1`);
}

export async function coverSlot(slotId: number, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const slot = await ownedSlot(user.schoolId, slotId);
  const cover = Number(form.get("cover_teacher_id"));
  if (!slot || !cover) redirect("/admin/timetable?view=cover");
  const [own] = await sql`select 1 from employees where id = ${cover} and school_id = ${user.schoolId} and status = 'active'`;
  if (!own) redirect("/admin/timetable?view=cover");
  const saved = await sql`
    insert into cover_assignments (school_id, slot_id, on_date, absent_teacher_id, cover_teacher_id)
    values (${user.schoolId}, ${slot.id}, current_date, ${slot.teacher_id}, ${cover})
    on conflict (slot_id, on_date) do update set cover_teacher_id = excluded.cover_teacher_id, assignment_id = null`
    .catch((e: { constraint_name?: string }) => { if (e.constraint_name === "cover_assignments_single") return null; throw e; });
  if (!saved) redirect("/cover?error=busy");
  const [u] = await sql<{ user_id: number | null }[]>`select user_id from employees where id = ${cover}`;
  if (u?.user_id) await sql`insert into notifications (user_id, title, body, link) values (${u.user_id}, 'Cover period assigned', ${`You are covering period ${slot.period} today.`}, '/teacher/timetable')`;
  await audit(user, "timetable.cover_assigned", "timetable_slot", slot.id, { cover_teacher_id: cover });
  revalidatePath("/admin/timetable");
  revalidatePath("/admin");
  redirect("/admin/timetable?view=cover&covered=1");
}

/** Publish: stamps the schedule and tells every teaching account it changed. */
export async function publishTimetable() {
  const user = await requireSchoolUser(["school_admin"]);
  await sql`
    insert into school_settings (school_id, key, value) values (${user.schoolId}, 'timetable_published', ${sql.json({ at: new Date().toISOString(), by: user.name })})
    on conflict (school_id, key) do update set value = excluded.value, updated_at = now()`;
  await sql`
    insert into notifications (user_id, title, body, link)
    select u.id, 'Timetable published', 'The weekly schedule has been updated. Check your periods.', case when u.role = 'teacher' then '/teacher/timetable' else '/student/timetable' end
    from users u where u.school_id = ${user.schoolId} and u.role in ('teacher', 'student') and u.status = 'active'`;
  await audit(user, "timetable.published", "school", user.schoolId);
  revalidatePath("/admin/timetable");
  redirect("/admin/timetable?published=1");
}
