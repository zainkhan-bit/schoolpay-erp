import "server-only";
import { cache } from "react";
import { sql } from "./db";

export const PERMISSION_GROUPS: { group: string; items: [string, string][] }[] = [
  { group: "Students", items: [["students.view", "View student records"], ["students.edit", "Edit student records"]] },
  { group: "Admissions", items: [["admissions.approve", "Approve or reject applications"]] },
  { group: "Attendance", items: [["attendance.mark", "Mark attendance"], ["attendance.edit", "Edit past attendance"]] },
  { group: "Fees", items: [["fees.collect", "Collect payments"], ["fees.refund", "Refund or reverse payments"]] },
  { group: "Exams", items: [["exams.enter_marks", "Enter marks"], ["exams.publish", "Publish results"]] },
  { group: "Staff", items: [["payroll.approve", "Approve payroll"], ["documents.issue", "Issue documents"]] },
  { group: "Operations", items: [["transport.manage", "Manage transport"], ["library.manage", "Manage library"]] },
  { group: "Administration", items: [["reports.view", "View reports"], ["settings.manage", "Manage settings"]] },
];
export const ALL_PERMISSIONS = PERMISSION_GROUPS.flatMap((g) => g.items.map(([k]) => k));
export const SCOPES = { all: "Whole school", assigned: "Assigned classes", own: "Own records only" } as const;

const allowedFor = cache(async (schoolId: number, role: string) => {
  const rows = await sql<{ permission: string }[]>`select permission from role_permissions where school_id = ${schoolId} and role = ${role}::user_role and allowed`;
  return new Set(rows.map((r) => r.permission));
});

/** School admins always have every permission; other roles follow the school's role_permissions table. */
export async function can(user: { role: string; schoolId: number | null }, permission: string) {
  if (user.role === "school_admin") return true;
  if (!user.schoolId) return false;
  return (await allowedFor(user.schoolId, user.role)).has(permission);
}
