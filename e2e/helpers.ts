import { expect, type Page } from "@playwright/test";

export const PASSWORD = "SchoolPay#2026";

/** Sign in as a demo user; completes the demo MFA step when the account requires it. */
export async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto("/login");
  await page.fill("#email", email);
  await page.fill("#password", password);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login")), page.click("button[type=submit]")]);
  if (page.url().includes("/verify")) {
    const code = (await page.locator("main").innerText()).match(/code is (\d{6})/)?.[1];
    expect(code).toBeTruthy();
    await page.fill("#code", code!);
    await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/verify")), page.click('button:has-text("Verify identity")')]);
  }
  await page.waitForLoadState("networkidle");
}

/** Collect uncaught page errors so each test can assert there were none. */
export function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("response", (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`); });
  return errors;
}

/** Every role: open each sidebar link plus the deeper workflow pages and check they render without server errors. */
export const EXTRA: Record<string, string[]> = {
  "admin@cedar.edu.pk": ["/accountant/gateways", "/accountant/gateways/new", 
    "/admin/setup", "/admin/setup?step=campus", "/admin/setup?step=year", "/admin/setup?step=invite", "/admin/campuses", "/admin/users", "/admin/users/new", "/admin/users/invite",
    "/admin/coordinators", "/admin/settings/branding", "/admin/settings/backup", "/admin/billing", "/admin/billing/expired", "/admin/announcements", "/admin/complaints",
    "/admin/timetable/wizard", "/admin/timetable/wizard?step=2", "/admin/timetable/wizard?step=3", "/admin/timetable/wizard?step=4", "/admin/timetable/allocation",
    "/admin/timetable/conflicts", "/admin/timetable/conflicts?show=unallocated", "/admin/exams/date-sheet", "/admin/exams/holds", "/admin/exams/grading", "/hr/attendance/qr", "/hr/attendance/geofence", "/hr/attendance/corrections",
    "/support", "/support/new", "/complaints", "/my-attendance", "/account/language", "/account/campus", "/account/authenticator", "/welcome", "/calendar?new=1",
  ],
  "accounts@cedar.edu.pk": ["/accountant/gateways/2", "/accountant/reconciliation?view=transfers", "/accountant/refunds", "/accountant/reconciliation?view=attempts&range=all", "/accountant/reconciliation?view=exceptions", "/accountant/reconciliation?view=refunds", "/accountant/reconciliation/import", "/support", "/complaints", "/my-attendance"],
  "teacher@cedar.edu.pk": ["/teacher/content", "/my-attendance", "/my-attendance/scan", "/complaints"],
  "hr@cedar.edu.pk": ["/hr/attendance", "/hr/attendance/qr", "/hr/attendance/geofence", "/hr/attendance/corrections"],
  "library@cedar.edu.pk": [],
  "transport@cedar.edu.pk": ["/transport/vehicles/1/tracker"],
  "parent@cedar.edu.pk": ["/complaints", "/support"],
  "student@cedar.edu.pk": ["/student/resources", "/complaints", "/support"],
  "coordinator@cedar.edu.pk": ["/coordinator", "/coordinator/students", "/coordinator/qr", "/coordinator/complaints"],
  "super@schoolpay.pk": ["/support"],
};
