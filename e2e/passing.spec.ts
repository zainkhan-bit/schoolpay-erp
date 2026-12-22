import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { signIn, trackErrors } from "./helpers";
import { db, promotionCase, testSchool, type TestSchool } from "./test-school";

/** The passing percentage each school sets for a year, from the setting to the published outcome. */
test.describe.configure({ mode: "serial" });
const CLASSES = [[1, ["A"], 30], [2, ["A"], 30]] as const satisfies Parameters<typeof testSchool>[1];
let forty: TestSchool, fifty: TestSchool;
const teacher: Record<string, string> = {};

test.beforeAll(async () => {
  forty = await testSchool("pass40", CLASSES, { nextYear: true });
  fifty = await testSchool("pass50", CLASSES, { nextYear: true });
  for (const [k, s] of Object.entries({ forty, fifty })) {
    teacher[k] = (await s.teacher("Maths Teacher", "1A")).email;
    await s.addStudent("Exact40", "1A", 1, [40, 40]);
    await s.addStudent("Mid45", "1A", 2, [45, 45]);
    await s.addStudent("Exact50", "1A", 3, [50, 50]);
    await s.addStudent("Under50", "1A", 4, [49.9, 50]); // 49.95%, which rounds to 50.0%
    await s.addStudent("Under40", "1A", 5, [39.9, 39.9]);
    await s.addStudent("Missing", "1A", 6, [90, null]);
  }
});

const setPercent = async (page: Page, percent: string) => {
  await page.goto("/admin/exams/grading");
  await page.locator("#percent").fill(percent);
  await page.getByRole("button", { name: "Save percentage" }).click();
  await expect(page.getByText("Grading settings saved.")).toBeVisible();
};
const examPage = (s: TestSchool) => `/admin/exams?exam=${s.exam}`;
const counts = async (page: Page) => Object.fromEntries((await page.getByRole("region", { name: "Pass and fail preview" }).locator("dl > div").allInnerTexts()).map((t) => t.split(/\s*\n\s*/)));
const publish = async (page: Page) => { await page.getByLabel("Publish with missing marks").check(); await page.getByRole("button", { name: "Finalize & publish results" }).click(); };
const outcomes = async (s: TestSchool) => Object.fromEntries(await Promise.all(Object.entries(s.student).map(async ([n, id]) => [n, (await promotionCase(id)).outcome])));

/** The threshold line in the teacher's gradebook, for the given exam. */
const gradebook = async (browser: Browser, email: string, exam: number) => {
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const page = await ctx.newPage();
  await signIn(page, email);
  await page.goto(`/teacher/gradebook?exam=${exam}`);
  const text = await page.getByText(/^Maximum marks:/).innerText();
  await ctx.close();
  return text;
};

test("a school without a percentage is told to set one and can't publish the final exam", async ({ page, browser }) => {
  expect(await gradebook(browser, teacher.forty, forty.exam)).toBe("Maximum marks: 100 · Setup needed. Passing threshold not set. Ask the school office to set the passing percentage for this academic year.");
  await signIn(page, forty.admin.email);
  await page.goto(`/admin/promotions?year=${forty.year1}`);
  await expect(page.getByText("No passing percentage is set for 2090–91, so nobody can be promoted.")).toBeVisible();
  await page.goto(examPage(forty));
  await expect(page.getByRole("region", { name: "Pass and fail preview" })).toContainText("Setup needed.");
  await publish(page);
  await expect(page.getByText("No passing percentage is set for this academic year. Set it")).toBeVisible();
  expect((await db`select status from exams where id = ${forty.exam}`)[0].status).toBe("marking");
  expect(await promotionCase(forty.student.Mid45)).toBeUndefined();
});

test("40% and 50% schools: the preview matches what publication decides", async ({ page, browser }) => {
  const errors = trackErrors(page);
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  for (const [s, percent, p, want] of [[forty, "40", page, { Pass: "4", Fail: "1", Pending: "1", "Staff decide": "0" }], [fifty, "50", await ctx.newPage(), { Pass: "1", Fail: "4", Pending: "1", "Staff decide": "0" }]] as const) {
    await signIn(p, s.admin.email);
    await setPercent(p, percent);
    await p.goto(examPage(s));
    await expect(p.getByRole("region", { name: "Pass and fail preview" })).toContainText(`Passing threshold: ${percent}%, set for the academic year`);
    expect(await counts(p)).toEqual(want);
    const line = `Maximum marks: 100 · Passing threshold: ${percent}% (${percent} of 100 marks), set for the academic year.`;
    expect(await gradebook(browser, s === forty ? teacher.forty : teacher.fifty, s.exam)).toBe(line);
    await publish(p);
    await expect(p.getByText("Results published.")).toBeVisible();
    expect(await counts(p)).toEqual(want);
    expect(await gradebook(browser, s === forty ? teacher.forty : teacher.fifty, s.exam)).toBe(line);
  }
  expect(await outcomes(forty)).toEqual({ Exact40: "pass", Mid45: "pass", Exact50: "pass", Under50: "pass", Under40: "fail", Missing: "pending" });
  expect(await outcomes(fifty)).toEqual({ Exact40: "fail", Mid45: "fail", Exact50: "pass", Under50: "fail", Under40: "fail", Missing: "pending" });
  const under = await promotionCase(fifty.student.Under50);
  expect(under.reason).toBe("Scored 49.95%, below the pass mark of 50%");
  expect(under.pass_percent).toBe(50);
  await ctx.close();
  expect(errors).toEqual([]);
});

test("changing the percentage later leaves published results alone, even after a correction", async ({ page, browser }) => {
  await signIn(page, forty.admin.email);
  await setPercent(page, "50");
  expect(await gradebook(browser, teacher.forty, forty.exam)).toContain("Passing threshold: 40% (40 of 100 marks)");
  await page.getByText("History of changes").click();
  await expect(page.getByText("40% to 50% · Office Admin")).toBeVisible();
  await page.goto(examPage(forty));
  await expect(page.getByRole("region", { name: "Pass and fail preview" })).toContainText("Passing threshold: 40%");
  await page.goto(`/admin/promotions?year=${forty.year1}`);
  await page.getByRole("button", { name: "Check promotions" }).click();
  await page.waitForURL(/checked=1/);
  expect(await outcomes(forty)).toMatchObject({ Mid45: "pass", Exact40: "pass" });

  // a corrected mark is judged by the saved 40%, not today's 50%
  await page.goto(`/admin/exams/sheet?exam=${forty.exam}&class=${forty.cls[1]}&subject=${forty.subject.Mathematics}`);
  await page.locator(`[name=m_${forty.student.Under40}]`).fill("41");
  await page.getByRole("button", { name: /save/i }).first().click();
  await page.waitForURL(/saved=1/);
  expect(await promotionCase(forty.student.Under40)).toMatchObject({ outcome: "review", pass_percent: 40 });
  await page.goto(`/admin/promotions/${(await promotionCase(forty.student.Mid45)).id}`);
  await expect(page.getByText("Judged with a passing percentage of 40%, set for the academic year.")).toBeVisible();
  await page.goto(`/report-cards/${forty.exam}/${forty.student.Mid45}`);
  await expect(page.getByText("Passing threshold", { exact: true }).locator("..")).toContainText("40%");
  await expect(page.getByText("Result", { exact: true }).locator("..")).toContainText("Pass");
});

test("withdrawing and publishing again uses the new percentage and flags who it affects", async ({ page }) => {
  await signIn(page, forty.admin.email);
  await page.goto(examPage(forty));
  await page.getByRole("button", { name: "Withdraw results" }).click();
  await expect(page.getByText("If published now")).toBeVisible();
  await expect(page.getByRole("region", { name: "Pass and fail preview" })).toContainText("Passing threshold: 50%");
  // the rule changes in another window between the preview and the click
  await db`update passing_policies set percent = 48 where academic_year_id = ${forty.year1}`;
  await publish(page);
  await expect(page.getByText("The passing rule was changed after you opened this page.")).toBeVisible();
  await db`update passing_policies set percent = 50 where academic_year_id = ${forty.year1}`;
  await page.goto(examPage(forty));
  await publish(page);
  await expect(page.getByText("Results published.")).toBeVisible();
  const c = await promotionCase(forty.student.Mid45);
  expect(c).toMatchObject({ outcome: "fail", state: "promoted", flag: "result_changed", pass_percent: 50 });
  await page.goto(`/admin/promotions/${c.id}`);
  await expect(page.getByText("Review needed.")).toBeVisible();
});

test("the setting is checked, kept per school and closed to other roles", async ({ page, browser }) => {
  await signIn(page, fifty.admin.email);
  await page.goto("/admin/exams/grading");
  await page.locator("#percent").evaluate((el: HTMLInputElement) => { el.max = "1000"; }); // past the browser's own check
  await page.locator("#percent").fill("140");
  await page.getByRole("button", { name: "Save percentage" }).click();
  await expect(page.getByText("Enter a passing percentage between 1 and 100")).toBeVisible();
  // another school's year is refused
  await page.locator("#year_id").evaluate((el: HTMLSelectElement, id) => { el.options[0].value = String(id); el.selectedIndex = 0; }, forty.year1);
  await page.locator("#percent").fill("10");
  await page.getByRole("button", { name: "Save percentage" }).click();
  await page.waitForURL(/error=percent/);
  expect((await db`select percent from passing_policies where academic_year_id = ${forty.year1}`)[0].percent).toBe(50);
  await page.goto("/admin/exams/grading");
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations.map((v) => v.id)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
  const teacher = await fifty.user("Some Teacher", "teacher");
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const t = await ctx.newPage();
  await signIn(t, teacher.email);
  await t.goto("/admin/exams/grading");
  await expect(t.locator("#percent")).toHaveCount(0);
  await ctx.close();
});
