"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";

export async function saveSchedule(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const value = {
    active: form.get("active") === "on",
    day: String(form.get("day") ?? "Monday"),
    time: String(form.get("time") ?? "06:00"),
    reports: form.getAll("reports").map(String),
    recipients: String(form.get("recipients") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  };
  await sql`insert into school_settings (school_id, key, value) values (${user.schoolId}, 'scheduled_report', ${sql.json(value)})
    on conflict (school_id, key) do update set value = excluded.value, updated_at = now()`;
  await audit(user, "report.schedule_saved", "school", user.schoolId, value);
  revalidatePath("/admin/reports");
  redirect("/admin/reports?scheduled=1");
}
