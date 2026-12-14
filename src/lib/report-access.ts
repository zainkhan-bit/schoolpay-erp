import "server-only";
import type { SessionUser } from "./auth";
import { can, permissionScope } from "./permissions";
import type { ReportFilters } from "./reports";

export async function permittedReportFilters(user: SessionUser, filters: ReportFilters): Promise<ReportFilters | null> {
  if (!(await can(user, "reports.view"))) return null;
  if (user.role !== "teacher") return filters;
  return { ...filters, teacherId: user.id, ownRecords: (await permissionScope(user)) === "own" };
}
