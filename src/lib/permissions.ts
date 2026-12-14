import "server-only";
import { redirect } from "next/navigation";
import { allowsRolePermission, roleScope } from "./permission-policy";
import { cache } from "react";
import { sql } from "./db";

export const PERMISSION_GROUPS: { group: string; items: [string, string][] }[] = [
  { group: "Students", items: [["students.view", "View student records"], ["students.edit", "Edit student records"]] },
  { group: "Admissions", items: [["admissions.approve", "Approve or reject applications"]] },
  { group: "Attendance", items: [["attendance.mark", "Mark attendance"], ["attendance.edit", "Edit past attendance"]] },
  { group: "Fees", items: [["fees.collect", "Collect payments"], ["fees.refund", "Refund or reverse payments"]] },
  { group: "Exams", items: [["exams.enter_marks", "Enter marks"], ["exams.publish", "Publish results"]] },
  { group: "Staff", items: [["payroll.approve", "Record payroll disbursement"], ["documents.issue", "Issue documents"]] },
  { group: "Operations", items: [["transport.manage", "Manage transport"], ["library.manage", "Manage library"]] },
  { group: "Administration", items: [["reports.view", "View reports"], ["settings.manage", "Manage settings"]] },
];
export const ALL_PERMISSIONS = PERMISSION_GROUPS.flatMap((g) => g.items.map(([k]) => k));
export const SCOPES = { all: "Whole school", assigned: "Assigned classes", own: "Own records only" } as const;

const configuration = cache(async (schoolId: number, role: string) => {
  const [rows, [scopes]] = await Promise.all([
    sql<{ permission: string; allowed: boolean }[]>`select permission, allowed from role_permissions where school_id = ${schoolId} and role = ${role}::user_role`,
    sql<{ value: Record<string, string> }[]>`select value from school_settings where school_id = ${schoolId} and key = 'role_scopes'`,
  ]);
  return { grants: new Map(rows.map((row) => [row.permission, row.allowed])), scope: roleScope(role, scopes?.value[role]) };
});

type SchoolActor = { role: string; schoolId: number | null };

export async function can(user: SchoolActor, permission: string) {
  if (!user.schoolId) return false;
  if (user.role === "school_admin") return true;
  const config = await configuration(user.schoolId, user.role);
  return allowsRolePermission(user.role, permission, config.grants.get(permission))
    && (user.role === "teacher" || config.scope === "all");
}

export function permissionScope(user: SchoolActor) {
  return user.schoolId ? configuration(user.schoolId, user.role).then((config) => config.scope) : Promise.resolve("own" as const);
}

export async function requirePermission(user: SchoolActor, permission: string) {
  if (!(await can(user, permission))) redirect("/forbidden");
}
