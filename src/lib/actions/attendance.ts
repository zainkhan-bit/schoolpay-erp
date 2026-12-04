"use server";

import { revalidatePath } from "next/cache";
import { audit, requireSchoolUser } from "../auth";
import { sql } from "../db";

export type RegisterState = { ok?: string; error?: string } | undefined;

const STATUSES = new Set(["present", "absent", "late", "leave"]);

/** Save a section's register for one day (upsert). Teachers can only save sections they teach. */
export async function saveRegister(sectionId: number, onDate: string, _: RegisterState, form: FormData): Promise<RegisterState> {
  const user = await requireSchoolUser(["school_admin", "teacher"]);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(onDate)) return { error: "Invalid date." };
  if (onDate > new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" })) return { error: "You can't mark attendance for a future date." };
  const [sec] = await sql`select se.id from sections se join classes c on c.id = se.class_id where se.id = ${sectionId} and c.school_id = ${user.schoolId}`;
  if (!sec) return { error: "Section not found." };
  if (user.role === "teacher") {
    const [ok] = await sql`
      select 1 from employees e where e.user_id = ${user.id} and (
        exists (select 1 from sections se where se.id = ${sectionId} and se.class_teacher_id = e.id)
        or exists (select 1 from section_subjects ss where ss.section_id = ${sectionId} and ss.teacher_id = e.id))`;
    if (!ok) return { error: "You don't teach this section." };
  }
  const students = await sql<{ id: number }[]>`select id from students where section_id = ${sectionId} and status = 'active'`;
  const rows: { student_id: number; status: string; note: string }[] = [];
  for (const s of students) {
    const st = String(form.get(`s_${s.id}`) ?? "");
    if (STATUSES.has(st)) rows.push({ student_id: s.id, status: st, note: String(form.get(`n_${s.id}`) ?? "").slice(0, 120) });
  }
  if (rows.length === 0) return { error: "Choose a status for at least one student." };

  const newlyAbsent = await sql.begin(async (tx) => {
    const before = await tx<{ student_id: number; status: string }[]>`select student_id, status from attendance where on_date = ${onDate} and student_id in ${tx(rows.map((r) => r.student_id))}`;
    const prev = new Map(before.map((b) => [b.student_id, b.status]));
    for (const r of rows) {
      await tx`
        insert into attendance (school_id, student_id, on_date, status, source, note, marked_by, marked_at)
        values (${user.schoolId}, ${r.student_id}, ${onDate}, ${r.status}, 'manual', ${r.note}, ${user.id}, now())
        on conflict (student_id, on_date) do update set status = excluded.status, note = excluded.note, marked_by = excluded.marked_by,
          marked_at = case when attendance.status = excluded.status then attendance.marked_at else now() end,
          source = case when attendance.status = excluded.status then attendance.source else 'manual' end`;
    }
    return rows.filter((r) => r.status === "absent" && prev.get(r.student_id) !== "absent").map((r) => r.student_id);
  });

  if (newlyAbsent.length) {
    await sql`
      insert into notifications (user_id, title, body, link)
      select g.user_id, 'Absence alert', s.full_name || ' was marked absent on ' || to_char(${onDate}::date, 'DD Mon') || '.', '/parent/attendance'
      from students s join guardians g on g.id = s.guardian_id where s.id in ${sql(newlyAbsent)} and g.user_id is not null`;
  }
  await audit(user, "attendance.saved", "section", sectionId, { date: onDate, marked: rows.length, absent: rows.filter((r) => r.status === "absent").length });
  revalidatePath("/admin/attendance");
  revalidatePath("/teacher/attendance");
  return { ok: `Attendance saved for ${rows.length} students${newlyAbsent.length ? ` · ${newlyAbsent.length} absence alert${newlyAbsent.length === 1 ? "" : "s"} sent` : ""}.` };
}
