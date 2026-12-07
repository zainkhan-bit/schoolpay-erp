import { describe, expect, it } from "vitest";
import { ALL_PERMISSIONS } from "../permissions";
import { DEFAULT_ROLE_PERMISSIONS, ROLE_PERMISSION_KEYS, defaultRolePermissionRows } from "../role-defaults";

describe("default role permissions for a new school", () => {
  it("covers exactly the permissions the roles screen shows", () => {
    expect([...ROLE_PERMISSION_KEYS].sort()).toEqual([...ALL_PERMISSIONS].sort());
  });
  it("only grants known permissions", () => {
    for (const allowed of Object.values(DEFAULT_ROLE_PERMISSIONS)) for (const p of allowed) expect(ALL_PERMISSIONS).toContain(p);
  });
  it("gives every editable staff role a full row set", () => {
    const rows = defaultRolePermissionRows(7);
    expect(new Set(rows.map((r) => r.role))).toEqual(new Set(["teacher", "accountant", "hr_officer", "librarian", "transport_manager"]));
    expect(rows).toHaveLength(5 * ALL_PERMISSIONS.length);
    expect(rows.every((r) => r.school_id === 7)).toBe(true);
  });
  it("matches the sensible defaults per role", () => {
    const allowed = (role: string) => defaultRolePermissionRows(1).filter((r) => r.role === role && r.allowed).map((r) => r.permission).sort();
    expect(allowed("teacher")).toEqual(["attendance.mark", "exams.enter_marks", "reports.view", "students.view"]);
    expect(allowed("accountant")).toEqual(["fees.collect", "fees.refund", "reports.view", "students.view"]);
    expect(allowed("hr_officer")).toEqual(["documents.issue", "payroll.approve", "reports.view"]);
    expect(allowed("librarian")).toEqual(["library.manage", "students.view"]);
    expect(allowed("transport_manager")).toEqual(["students.view", "transport.manage"]);
  });
  it("never hands settings or refunds-of-others to non-finance staff by default", () => {
    const rows = defaultRolePermissionRows(1).filter((r) => r.allowed);
    expect(rows.some((r) => r.permission === "settings.manage")).toBe(false);
    expect(rows.filter((r) => r.permission === "fees.refund").map((r) => r.role)).toEqual(["accountant"]);
  });
});
