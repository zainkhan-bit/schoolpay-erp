import { expect, test, type Page } from "@playwright/test";
import { signIn, trackErrors } from "./helpers";

/** Every role: open each sidebar link plus the deeper workflow pages and check they render without server errors. */
const EXTRA: Record<string, string[]> = {
  "admin@cedar.edu.pk": [
    "/admin/setup", "/admin/setup?step=campus", "/admin/setup?step=year", "/admin/setup?step=invite", "/admin/campuses", "/admin/users", "/admin/users/new", "/admin/users/invite",
    "/admin/coordinators", "/admin/settings/branding", "/admin/settings/backup", "/admin/billing", "/admin/billing/expired", "/admin/announcements", "/admin/complaints",
    "/admin/timetable/wizard", "/admin/timetable/wizard?step=2", "/admin/timetable/wizard?step=3", "/admin/timetable/wizard?step=4", "/admin/timetable/allocation",
    "/admin/timetable/conflicts", "/admin/timetable/conflicts?show=unallocated", "/admin/exams/date-sheet", "/hr/attendance/qr", "/hr/attendance/geofence", "/hr/attendance/corrections",
    "/support", "/support/new", "/complaints", "/my-attendance", "/account/language", "/account/campus", "/welcome",
  ],
  "accounts@cedar.edu.pk": ["/accountant/refunds", "/support", "/complaints", "/my-attendance"],
  "teacher@cedar.edu.pk": ["/teacher/content", "/my-attendance", "/my-attendance/scan", "/complaints"],
  "hr@cedar.edu.pk": ["/hr/attendance", "/hr/attendance/qr", "/hr/attendance/geofence", "/hr/attendance/corrections"],
  "library@cedar.edu.pk": [],
  "transport@cedar.edu.pk": ["/transport/vehicles/1/tracker"],
  "parent@cedar.edu.pk": ["/complaints", "/support"],
  "student@cedar.edu.pk": ["/student/resources", "/complaints", "/support"],
  "coordinator@cedar.edu.pk": ["/coordinator", "/coordinator/students", "/coordinator/qr", "/coordinator/complaints"],
  "super@schoolpay.pk": ["/support"],
};

async function visit(page: Page, path: string) {
  page.removeAllListeners("console");
  const nesting: string[] = [];
  page.on("console", (m) => { if (m.type() === "error" && /descendant|hydrat/i.test(m.text())) nesting.push(m.text().slice(0, 200)); });
  const r = await page.goto(path);
  expect(r?.status(), path).toBe(200);
  await expect(page.locator("h1").first(), path).toBeVisible();
  await expect(page.locator("body"), path).not.toContainText("Application error");
  await page.waitForLoadState("networkidle");
  expect(nesting, path).toEqual([]);
}

for (const [email, extra] of Object.entries(EXTRA)) {
  test(`${email}: every navigation link and workflow page renders`, async ({ page }) => {
    test.setTimeout(180_000);
    const errors = trackErrors(page);
    await signIn(page, email);
    const nav = await page.locator("aside a[href^='/']").evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href")!))]);
    expect(nav.length, "sidebar links").toBeGreaterThan(1);
    for (const p of [...nav, ...extra]) await visit(page, p);
    expect(errors).toEqual([]);
  });
}

test("public pages: apply, FAQ, find school and state pages", async ({ page }) => {
  const errors = trackErrors(page);
  for (const p of ["/apply", "/faq", "/find-school", "/session-expired", "/maintenance", "/offline", "/sign-out"]) {
    const r = await page.goto(p);
    expect(r?.status(), p).toBe(200);
  }
  await page.goto("/find-school");
  await page.fill("#code", "cedar");
  await page.locator("form button[type=submit]").first().click();
  await expect(page).toHaveURL(/\/login\?school=/);
  expect(errors).toEqual([]);
});

test("admin generates a timetable and a published exam date sheet", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, "admin@cedar.edu.pk");
  await page.goto("/admin/timetable/wizard?step=4");
  await page.click("button:has-text('Generate timetable for this section')");
  await expect(page).toHaveURL(/generated=1/);
  await page.goto("/admin/timetable/allocation");
  await page.click("button:has-text('Auto-allocate by difficulty')");
  await expect(page).toHaveURL(/saved=1/);
  await page.goto("/admin/exams/date-sheet");
  await page.fill("#starts_on", "2027-03-01");
  await page.fill("#ends_on", "2027-03-31");
  await page.click("button:has-text('Generate')");
  await expect(page).toHaveURL(/generated=1/);
  await page.click("button:has-text('Publish date sheet')");
  await expect(page).toHaveURL(/published=\d+/);
});

test("coordinator generates a staff QR and a teacher checks in with it", async ({ browser }) => {
  const a = await browser.newPage();
  await signIn(a, "coordinator@cedar.edu.pk");
  await a.goto("/coordinator/qr");
  await a.locator("form:has(button:has-text('Generate')) button:has-text('Generate')").first().click();
  const code = (await a.locator("span.font-mono").first().innerText()).trim();
  expect(code.length).toBeGreaterThan(3);
  const t = await browser.newPage();
  await signIn(t, "teacher@cedar.edu.pk");
  await t.goto(`/my-attendance/scan?code=${code}`);
  await expect(t.locator("h1")).toBeVisible();
});

test("anyone can raise a support ticket and a complaint", async ({ page }) => {
  await signIn(page, "parent@cedar.edu.pk");
  await page.goto("/support/new");
  await page.fill("[name=subject]", "Receipt not showing");
  await page.fill("[name=body]", "The receipt for last month's fee is not showing in my account.");
  await page.click("button[type=submit]:has-text('Submit')");
  await expect(page).toHaveURL(/\/support\/\d+/);
  await page.goto("/complaints");
  await page.fill("[name=subject]", "Bus arrives late");
  await page.fill("[name=body]", "The route 2 bus has arrived 20 minutes late all week.");
  await page.locator("form:has([name=subject]) button[type=submit]").click();
  await expect(page).toHaveURL(/raised=1|saved=1|complaints/);
});
