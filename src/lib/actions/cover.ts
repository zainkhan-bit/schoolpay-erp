"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit } from "../auth";
import { requireCoverManager } from "../cover-access";
import { autoAssign } from "../cover-core";
import { sql } from "../db";
import { loadCoverPlan, type PlanPeriod } from "../queries/cover";

const isoDay = z.iso.date();
const nice = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

async function notifyCover(teacherId: number, day: string, p: PlanPeriod, note: string) {
  const [u] = await sql<{ user_id: number | null }[]>`select user_id from employees where id = ${teacherId}`;
  if (!u?.user_id) return;
  const body = `${nice(day)} · period ${p.period} (${p.startsAt}) · ${p.section} ${p.subject}, for ${p.absentName}.${note ? ` Note: ${note}` : ""}`;
  await sql`insert into notifications (user_id, title, body, link) values (${u.user_id}, 'Cover lesson assigned', ${body}, '/teacher')`;
}

function refresh(day: string) {
  revalidatePath("/cover");
  revalidatePath("/admin");
  revalidatePath("/teacher");
  return `/cover?date=${day}`;
}

export async function assignCoverTeacher(day: string, slotId: number, form: FormData) {
  const user = await requireCoverManager();
  if (!isoDay.safeParse(day).success) redirect("/cover");
  const teacherId = Number(form.get("teacher_id"));
  const note = String(form.get("note") ?? "").trim().slice(0, 200);
  const plan = await loadCoverPlan(user.schoolId, day);
  const p = plan.periods.find((x) => x.slotId === slotId);
  if (!p) redirect(`/cover?date=${day}&error=missing`);
  if (!p.suggestions.some((s) => s.id === teacherId)) redirect(`/cover?date=${day}&error=busy`);
  await sql`
    insert into cover_assignments (school_id, slot_id, on_date, absent_teacher_id, cover_teacher_id, assigned_by, note)
    values (${user.schoolId}, ${slotId}, ${day}, ${p.absentTeacherId}, ${teacherId}, ${user.id}, ${note})
    on conflict (slot_id, on_date) do update set cover_teacher_id = excluded.cover_teacher_id, assigned_by = excluded.assigned_by, note = excluded.note, created_at = now()`;
  await notifyCover(teacherId, day, p, note);
  await audit(user, "cover.assigned", "timetable_slot", slotId, { day, cover_teacher_id: teacherId });
  redirect(`${refresh(day)}&assigned=1`);
}

export async function removeCoverTeacher(day: string, slotId: number) {
  const user = await requireCoverManager();
  if (!isoDay.safeParse(day).success) redirect("/cover");
  const [gone] = await sql<{ cover_teacher_id: number | null }[]>`
    delete from cover_assignments where school_id = ${user.schoolId} and slot_id = ${slotId} and on_date = ${day} returning cover_teacher_id`;
  if (gone?.cover_teacher_id) {
    const [u] = await sql<{ user_id: number | null }[]>`select user_id from employees where id = ${gone.cover_teacher_id}`;
    if (u?.user_id) await sql`insert into notifications (user_id, title, body, link) values (${u.user_id}, 'Cover lesson cancelled', ${`Your cover lesson on ${nice(day)} is no longer needed.`}, '/teacher')`;
    await audit(user, "cover.removed", "timetable_slot", slotId, { day });
  }
  redirect(`${refresh(day)}&removed=1`);
}

/** Give every open period the best free teacher, sharing the load fairly. */
export async function autoAssignCovers(day: string) {
  const user = await requireCoverManager();
  if (!isoDay.safeParse(day).success) redirect("/cover");
  const plan = await loadCoverPlan(user.schoolId, day);
  const picks = autoAssign(plan.periods, plan.teachers, new Set(plan.absent.map((a) => a.id)));
  for (const pick of picks) {
    const p = plan.periods.find((x) => x.slotId === pick.slotId)!;
    const r = await sql`
      insert into cover_assignments (school_id, slot_id, on_date, absent_teacher_id, cover_teacher_id, assigned_by)
      values (${user.schoolId}, ${pick.slotId}, ${day}, ${p.absentTeacherId}, ${pick.teacherId}, ${user.id})
      on conflict (slot_id, on_date) do nothing`;
    if (r.count) await notifyCover(pick.teacherId, day, p, "");
  }
  await audit(user, "cover.auto_assigned", "school", user.schoolId, { day, periods: picks.length });
  const left = plan.periods.filter((p) => !p.coverTeacherId).length - picks.length;
  redirect(`${refresh(day)}&auto=${picks.length}&left=${left}`);
}
