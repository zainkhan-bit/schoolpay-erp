export const ROLE_GRANTS: Readonly<Record<string, readonly string[]>> = {
  teacher: ["attendance.mark", "attendance.edit", "exams.enter_marks", "reports.view"],
  accountant: ["fees.collect", "fees.refund", "payroll.approve", "reports.view"],
  hr_officer: ["payroll.approve", "documents.issue", "reports.view"],
  librarian: ["library.manage"],
  transport_manager: ["transport.manage"],
};

export function allowsRolePermission(role: string, permission: string, override?: boolean) {
  return role === "school_admin" || Boolean(Object.hasOwn(ROLE_GRANTS, role) && ROLE_GRANTS[role].includes(permission) && (override ?? true));
}

export function roleScope(role: string, value?: string) {
  if (role === "school_admin") return "all";
  if (value === "own") return "own";
  if (role === "teacher" || value === "assigned") return "assigned";
  return "all";
}
