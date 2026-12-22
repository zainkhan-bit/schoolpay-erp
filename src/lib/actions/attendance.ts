"use server";

import { revalidatePath } from "next/cache";
import { audit, requireSchoolUser } from "../auth";
import { can, permissionScope } from "../permissions";
import { sql } from "../db";
import { todayISO } from "../format";
import { onRollOn } from "../school-filters";

export type RegisterState = { ok?: string; error?: string } | undefined;

const STATUSES = new Set(["present", "absent", "late", "leave"]);

/** Save a section's register for one day (upsert). Teachers can only save sections they teach. */
export async function saveRegister(sectionId: number, onDate: string, _: RegisterState, form: FormData): Promise<RegisterState> {
  const user = await requireSchoolUser(["school_admin", "teacher"]);
  if (!(await can(user, "attendance.mark"))) return { error: "Your role cannot mark attendance." };
  const [canEdit, scope] = await Promise.all([can(user, "attendance.edit"), permissionScope(user)]);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(onDate)) return { error: "Invalid date." };
  if (onDate > new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" })) return { error: "You can't mark attendance for a future date." };
  const [sec] = await sql`select se.id from sections se join classes c on c.id = se.class_id where se.id = ${sectionId} and c.school_id = ${user.schoolId}`;
  if (!sec) return { error: "Section not found." };
  if (user.role === "teacher") {
    // a covering teacher works with the section only while covering it, and only on the days covered
    const today = todayISO();
    const [ok] = await sql<{ now: boolean; then: boolean }[]>`
      select acts_for_section(e.id, ${sectionId}, ${today}) as now, teaches_section(e.id, ${sectionId}, ${today}) or acts_for_section(e.id, ${sectionId}, ${onDate}) as then
      from employees e where e.user_id = ${user.id} and e.school_id = ${user.schoolId}`;
    if (!ok?.now) return { error: "You don't teach this section." };
    if (!ok.then) return { error: "You cover this section on other days, not this one." };
  }
  const students = await sql<{ id: number }[]>`select s.id from students s where ${onRollOn(sectionId, onDate)}`;
  const rows: { student_id: number; status: string; baseline: string | null }[] = [];
  for (const s of students) {
    const st = String(form.get(`s_${s.id}`) ?? "");
    if (STATUSES.has(st)) rows.push({ student_id: s.id, status: st, baseline: form.has(`b_${s.id}`) ? String(form.get(`b_${s.id}`)) : null });
  }
  if (rows.length === 0) return { error: "Choose a status for at least one student." };

  const conflict = new Error("Attendance changed elsewhere. Reload the register before saving.");
  const forbiddenEdit = new Error("Your role cannot change one or more existing attendance marks.");
  const result = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${sectionId}, (${onDate}::date - date '2000-01-01'))`;
    const before = await tx<{ student_id: number; status: string; marked_by: number | null }[]>`select student_id, status, marked_by from attendance where on_date = ${onDate} and student_id in ${tx(rows.map((r) => r.student_id))} for update`;
    const prev = new Map(before.map((b) => [b.student_id, b.status]));
    if (rows.some((r) => r.baseline !== null && r.baseline !== (prev.get(r.student_id) ?? ""))) throw conflict;
    const edited = rows.filter((r) => prev.get(r.student_id) !== r.status);
    const touched = new Set(edited.map((row) => row.student_id));
    if (before.some((row) => touched.has(row.student_id) && (!canEdit || (scope === "own" && row.marked_by !== user.id)))) throw forbiddenEdit;
    if (!edited.length) return { edited, newlyAbsent: [] };
    const saved = await tx`
      insert into attendance ${tx(edited.map((r) => ({ school_id: user.schoolId, student_id: r.student_id, on_date: onDate, status: r.status, source: "manual", note: "", marked_by: user.id })))}
      on conflict (student_id, on_date) do update set status = excluded.status, marked_by = excluded.marked_by,
        marked_at = case when attendance.status = excluded.status then attendance.marked_at else now() end,
        source = 'manual'
      where attendance.student_id in ${tx(before.length ? before.map((r) => r.student_id) : [0])}
      returning student_id`;
    if (saved.length !== edited.length) throw conflict;
    const newlyAbsent = edited.filter((r) => r.status === "absent" && prev.get(r.student_id) !== "absent").map((r) => r.student_id);
    return { edited, newlyAbsent };
  }).catch((error: unknown) => {
    if (error === forbiddenEdit) return { error: forbiddenEdit.message } as const;
    if (error === conflict) return null;
    throw error;
  });
  if (!result) return { error: conflict.message };
  if ("error" in result) return { error: result.error };
  const { edited, newlyAbsent } = result;
  if (!edited.length) return { ok: "Attendance is already up to date." };

  if (newlyAbsent.length) {
    await sql`
      insert into notifications (user_id, title, body, link)
      select g.user_id, 'Absence alert', s.full_name || ' was marked absent on ' || to_char(${onDate}::date, 'DD Mon') || '.', '/parent/attendance'
      from students s join guardians g on g.id = s.guardian_id where s.id in ${sql(newlyAbsent)} and g.user_id is not null`;
  }
  await audit(user, "attendance.saved", "section", sectionId, { date: onDate, marked: edited.length, corrections: edited.filter((r) => r.baseline).map((r) => ({ studentId: r.student_id, from: r.baseline, to: r.status })), absent: edited.filter((r) => r.status === "absent").length });
  revalidatePath("/admin/attendance");
  revalidatePath("/teacher/attendance");
  return { ok: `Attendance saved for ${edited.length} ${edited.length === 1 ? "student" : "students"} on ${onDate}${newlyAbsent.length ? ` · ${newlyAbsent.length} absence alert${newlyAbsent.length === 1 ? "" : "s"} sent` : ""}.` };
}
