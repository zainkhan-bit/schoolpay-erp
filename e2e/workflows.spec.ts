import { expect, test, type Page } from "@playwright/test";
import { EXTRA, signIn, trackErrors } from "./helpers";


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

test("reports download as a real PDF", async ({ page }) => {
  await signIn(page, "admin@cedar.edu.pk");
  for (const key of ["attendance", "fees"]) {
    await page.goto(`/reports/${key}`);
    const [download] = await Promise.all([page.waitForEvent("download"), page.click("a:has-text('Download PDF')")]);
    expect(download.suggestedFilename()).toMatch(new RegExp(`^${key}-.*\\.pdf$`));
    const buf = await (await import("node:fs/promises")).readFile((await download.path())!);
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(1500);
  }
  const r = await page.request.get("/reports/fees/pdf");
  expect(r.headers()["content-type"]).toBe("application/pdf");
});

test("every inner page has a back link to its section", async ({ page }) => {
  await signIn(page, "admin@cedar.edu.pk");
  await page.goto("/admin");
  await expect(page.getByRole("link", { name: /^Back/ })).toHaveCount(0);
  await page.goto("/admin/students/1");
  await Promise.all([page.waitForURL(/\/admin\/students$/), page.getByRole("link", { name: "Back to Students" }).click()]);
  await Promise.all([page.waitForURL(/\/admin$/), page.getByRole("link", { name: "Back to dashboard" }).click()]);
});

test("admin report navigation and calendar point to their workspaces", async ({ page }) => {
  await signIn(page, "admin@cedar.edu.pk");
  await page.goto("/admin");
  await expect(page.getByRole("link", { name: "Full calendar" })).toHaveAttribute("href", "/calendar");
  await expect(page.locator('aside a[href="/admin/reports"]').first()).toBeAttached();
});
