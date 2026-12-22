"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit } from "../auth";
import { requireCoverManager } from "../cover-access";
import { autoAssign } from "../cover-core";
import { sql } from "../db";
import { isCoverage, type Kind } from "../assignments-core";
import { assignTeacher, endAssignment, type AssignmentInput, type Preview } from "../assignments";
import { loadCoverPlan, type PlanPeriod } from "../queries/cover";

/** The database refuses a teacher two lessons in the same period, whichever screen they come from. */
const doubleBooked = (e: unknown) => (e as { constraint_name?: string }).constraint_name === "cover_assignments_single";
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
  const saved = await sql`
    insert into cover_assignments (school_id, slot_id, on_date, absent_teacher_id, cover_teacher_id, assigned_by, note)
    values (${user.schoolId}, ${slotId}, ${day}, ${p.absentTeacherId}, ${teacherId}, ${user.id}, ${note})
    on conflict (slot_id, on_date) do update set cover_teacher_id = excluded.cover_teacher_id, assigned_by = excluded.assigned_by, note = excluded.note, assignment_id = null, created_at = now()`.catch((e: unknown) => { if (doubleBooked(e)) return null; throw e; });
  if (!saved) redirect(`/cover?date=${day}&error=busy`);
  await notifyCover(teacherId, day, p, note);
  await audit(user, "cover.assigned", "timetable_slot", slotId, { day, cover_teacher_id: teacherId });
  redirect(`${refresh(day)}&assigned=1`);
}

export async function removeCoverTeacher(day: string, slotId: number) {
  const user = await requireCoverManager();
  if (!isoDay.safeParse(day).success) redirect("/cover");
  // a lesson taken off an assignment stays off when its coverage is worked out again
  const [gone] = await sql<{ cover_teacher_id: number | null }[]>`
    with gone as (delete from cover_assignments where school_id = ${user.schoolId} and slot_id = ${slotId} and on_date = ${day} returning cover_teacher_id, assignment_id),
      skip as (update teacher_assignments a set skips = a.skips || to_jsonb(${`${day}:${slotId}`}::text) from gone where a.id = gone.assignment_id returning a.id)
    select cover_teacher_id from gone`;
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
  let done = 0;
  for (const pick of picks) {
    const p = plan.periods.find((x) => x.slotId === pick.slotId)!;
    const r = await sql`
      insert into cover_assignments (school_id, slot_id, on_date, absent_teacher_id, cover_teacher_id, assigned_by)
      values (${user.schoolId}, ${pick.slotId}, ${day}, ${p.absentTeacherId}, ${pick.teacherId}, ${user.id})
      on conflict (slot_id, on_date) do nothing`.catch((e: unknown) => { if (doubleBooked(e)) return null; throw e; });
    if (r?.count) { done++; await notifyCover(pick.teacherId, day, p, ""); }
  }
  await audit(user, "cover.auto_assigned", "school", user.schoolId, { day, periods: done });
  const left = plan.periods.filter((p) => !p.coverTeacherId).length - done;
  redirect(`${refresh(day)}&auto=${done}&left=${left}`);
}

// ── Class, section and full-day assignments ────────────────────────────
export type AssignState = { ok?: string; error?: string; preview?: Preview } | undefined;

const assignment = z.object({
  kind: z.enum(["class_teacher", "section_teacher", "full_day", "substitute"]),
  class_id: z.coerce.number().int().min(0), section_id: z.coerce.number().int().min(0).default(0), employee_id: z.coerce.number().int().positive(), replaces_id: z.coerce.number().int().min(0).default(0),
  starts_on: isoDay, ends_on: z.union([z.literal(""), isoDay]), note: z.string().trim().max(200).default(""),
});

/** First press checks and shows the clashes; the second, with the same details, saves. */
export async function saveAssignment(_: AssignState, form: FormData): Promise<AssignState> {
  const user = await requireCoverManager();
  const d = assignment.safeParse(Object.fromEntries(form));
  if (!d.success) return { error: { employee_id: "Choose the teacher.", starts_on: "Choose the first day.", ends_on: "Choose the last day." }[String(d.error.issues[0]?.path[0])] ?? "Check the details and try again." };
  const v = d.data, kind: Kind = v.kind, on = (k: string) => form.get(k) === "on";
  const days = form.getAll("weekdays").map(Number).sort();
  const input: AssignmentInput = {
    kind, classId: v.section_id || !v.class_id ? null : v.class_id, sectionId: kind === "class_teacher" ? null : v.section_id || null,
    allSections: kind === "class_teacher" && on("all_sections"), employeeId: v.employee_id, replacesId: kind === "substitute" ? v.replaces_id || null : null,
    startsOn: v.starts_on, endsOn: v.ends_on || null, weekdays: isCoverage(kind) && on("repeat") ? days : null, teaches: !isCoverage(kind) && on("teaches"), note: v.note,
  };
  if (kind === "class_teacher" && v.class_id) input.classId = v.class_id;
  const r = await assignTeacher(user.schoolId, user.id, input, { seen: String(form.get("seen") ?? "") || null, replaceRole: on("replace_role"), skipClashes: on("skip_clashes") });
  if (!r.ok) return { error: r.error, preview: r.preview };
  if (!r.replayed) await audit(user, "assignment.created", "teacher_assignment", r.id, { ...input });
  refreshAssignments();
  return { ok: r.message };
}

export async function endTeacherAssignment(id: number, back: string, form: FormData) {
  const user = await requireCoverManager();
  const lastDay = String(form.get("last_day") ?? ""), reason = String(form.get("reason") ?? "").trim().slice(0, 200);
  const r = await endAssignment(user.schoolId, user.id, id, lastDay, reason);
  if (r.ok) await audit(user, "assignment.ended", "teacher_assignment", id, { lastDay, reason });
  refreshAssignments();
  const to = back.startsWith("/cover/assignments") ? back : "/cover/assignments";
  redirect(`${to}${to.includes("?") ? "&" : "?"}${r.ok ? "ended" : "failed"}=${encodeURIComponent(r.message)}`);
}

function refreshAssignments() {
  for (const p of ["/cover", "/teacher", "/admin/academics", "/admin/timetable", "/admin/attendance", "/student", "/parent"]) revalidatePath(p, "layout");
}
