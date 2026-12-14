import { describe, expect, it } from "vitest";
import { allowsRolePermission, roleScope } from "../permission-policy";

describe("workspace permissions", () => {
  it("preserves existing role permissions by default and respects explicit denials", () => {
    expect(allowsRolePermission("teacher", "attendance.mark")).toBe(true);
    expect(allowsRolePermission("teacher", "attendance.mark", false)).toBe(false);
    expect(allowsRolePermission("teacher", "exams.publish", true)).toBe(false);
    expect(allowsRolePermission("accountant", "fees.collect")).toBe(true);
    expect(allowsRolePermission("school_admin", "fees.collect", false)).toBe(true);
  });

  it("keeps teacher class work within assigned sections even when whole-school scope is selected", () => {
    expect(roleScope("teacher", "all")).toBe("assigned");
    expect(roleScope("teacher", "own")).toBe("own");
    expect(roleScope("accountant", undefined)).toBe("all");
  });
});
