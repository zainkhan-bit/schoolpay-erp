"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit, requireSchoolUser } from "@/lib/auth";
import { listReportRecipients, resolveScheduledReports } from "@/lib/scheduled-reports";
import { reportScheduleSchema } from "@/lib/scheduled-report-core";
import { saveSetting } from "@/lib/settings";

export async function saveSchedule(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const parsed = reportScheduleSchema.safeParse({
    active: form.get("active") === "on",
    day: form.get("day"),
    time: form.get("time"),
    reports: [...new Set(form.getAll("reports").map(String))],
    recipientIds: [...new Set(form.getAll("recipients").map(Number))],
  });
  if (!parsed.success) redirect("/admin/reports?scheduleError=invalid");
  const schedule = parsed.data;
  const reports = resolveScheduledReports(schedule.reports);
  if (reports.length !== schedule.reports.length || (schedule.active && (!reports.length || !schedule.recipientIds.length))) {
    redirect("/admin/reports?scheduleError=invalid");
  }
  const recipients = await listReportRecipients(user.schoolId);
  if (schedule.recipientIds.some((id) => !recipients.some((recipient) =>
    recipient.id === id && reports.every((report) => report.roles.includes(recipient.role))))) {
    redirect("/admin/reports?scheduleError=recipients");
  }
  await saveSetting(user.schoolId, "scheduled_report", schedule);
  await audit(user, "report.schedule_saved", "school", user.schoolId, schedule);
  revalidatePath("/admin/reports");
  redirect("/admin/reports?scheduled=1");
}
