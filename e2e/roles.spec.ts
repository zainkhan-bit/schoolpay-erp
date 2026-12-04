import { expect, test } from "@playwright/test";
import { signIn, trackErrors } from "./helpers";

const ROLES: [string, string, string[]][] = [
  ["admin@cedar.edu.pk", "/admin", ["/admin/students", "/admin/admissions", "/admin/fees", "/admin/exams", "/admin/settings", "/admin/assistant"]],
  ["accounts@cedar.edu.pk", "/accountant", ["/accountant/cash-book", "/accountant/invoices", "/accountant/expenses", "/accountant/reconciliation"]],
  ["teacher@cedar.edu.pk", "/teacher", ["/teacher/attendance", "/teacher/gradebook", "/teacher/homework", "/teacher/timetable"]],
  ["hr@cedar.edu.pk", "/hr", []],
  ["library@cedar.edu.pk", "/library", []],
  ["transport@cedar.edu.pk", "/transport", ["/transport/routes", "/transport/vehicles", "/transport/tracking", "/transport/trips"]],
  ["parent@cedar.edu.pk", "/parent", ["/parent/child", "/parent/fees", "/parent/attendance", "/parent/results", "/parent/transport"]],
  ["student@cedar.edu.pk", "/student", ["/student/homework", "/student/timetable", "/student/results", "/student/documents"]],
  ["super@schoolpay.pk", "/platform", ["/platform/schools", "/platform/signup-requests", "/platform/plans", "/platform/billing", "/platform/audit"]],
];

for (const [email, home, pages] of ROLES) {
  test(`${email} reaches every page in their workspace`, async ({ page }) => {
    const errors = trackErrors(page);
    await signIn(page, email);
    expect(new URL(page.url()).pathname).toBe(home);
    for (const p of pages) {
      const r = await page.goto(p);
      expect(r?.status(), p).toBe(200);
      await expect(page.locator("h1").first()).toBeVisible();
    }
    expect(errors).toEqual([]);
  });
}

test("roles cannot open other workspaces", async ({ page }) => {
  await signIn(page, "parent@cedar.edu.pk");
  for (const p of ["/admin", "/accountant", "/platform", "/student"]) {
    await page.goto(p);
    expect(page.url()).toContain("/forbidden");
  }
});
