"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql, together } from "@/lib/db";
import { safePath } from "@/lib/safe-path";

/** Resolve several exceptions at once; "present"/"absent" also write the attendance record. */
export async function resolveExceptions(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const ids = form.getAll("ids").map(Number).filter(Boolean);
  const outcome = String(form.get("outcome") ?? "present");
  const note = String(form.get("note") ?? "").trim();
  const back = safePath(form.get("back"), "/admin/attendance/exceptions");
  if (!ids.length) redirect(`${back}${back.includes("?") ? "&" : "?"}error=none`);
  const rows = await sql<{ id: number; student_id: number | null; employee_id: number | null; on_date: string }[]>`
    select id, student_id, employee_id, on_date::text from attendance_exceptions where id in ${sql(ids)} and school_id = ${user.schoolId} and status = 'open'`;
  await together(async () => {
    for (const r of rows) {
      if (outcome !== "ignore") {
        if (r.student_id) await sql`
          insert into attendance (school_id, student_id, on_date, status, source, note, marked_by) values (${user.schoolId}, ${r.student_id}, ${r.on_date}, ${outcome}, 'manual', 'Biometric exception corrected', ${user.id})
          on conflict (student_id, on_date) do update set status = excluded.status, note = excluded.note, marked_by = excluded.marked_by, marked_at = now()`;
        if (r.employee_id) await sql`
          insert into staff_attendance (school_id, employee_id, on_date, status, source) values (${user.schoolId}, ${r.employee_id}, ${r.on_date}, ${outcome}, 'manual')
          on conflict (employee_id, on_date) do update set status = excluded.status, source = 'manual'`;
      }
      await sql`update attendance_exceptions set status = ${outcome === "ignore" ? "ignored" : "resolved"}, resolution = ${note || (outcome === "ignore" ? "Ignored" : `Marked ${outcome}`)} where id = ${r.id}`;
    }
    await audit(user, "attendance.exceptions_resolved", "attendance_exception", ids.join(","), { outcome, count: rows.length });
  });
  revalidatePath("/admin/attendance/exceptions");
  redirect(`${back}${back.includes("?") ? "&" : "?"}resolved=${rows.length}`);
}
