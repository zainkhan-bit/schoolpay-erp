/**
 * Starting permissions for each staff role in a newly created school.
 * School admins always have every permission (see can() in permissions.ts); the
 * school admin can change these later at /admin/roles.
 * Plain module (no server-only import) so the seed script and tests can use it.
 */
export const ROLE_PERMISSION_KEYS = [
  "students.view", "students.edit", "admissions.approve", "attendance.mark", "attendance.edit",
  "fees.collect", "fees.refund", "exams.enter_marks", "exams.publish", "payroll.approve",
  "documents.issue", "transport.manage", "library.manage", "reports.view", "settings.manage",
] as const;

export const DEFAULT_ROLE_PERMISSIONS: Record<string, readonly string[]> = {
  teacher: ["students.view", "attendance.mark", "exams.enter_marks", "reports.view"],
  accountant: ["students.view", "fees.collect", "fees.refund", "reports.view"],
  hr_officer: ["payroll.approve", "documents.issue", "reports.view"],
  librarian: ["students.view", "library.manage"],
  transport_manager: ["students.view", "transport.manage"],
};

/** One row per (role, permission) so the roles screen shows every switch, allowed or not. */
export function defaultRolePermissionRows(schoolId: number) {
  return Object.entries(DEFAULT_ROLE_PERMISSIONS).flatMap(([role, allowed]) =>
    ROLE_PERMISSION_KEYS.map((permission) => ({ school_id: schoolId, role, permission, allowed: allowed.includes(permission) })),
  );
}
