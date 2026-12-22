import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { signIn, trackErrors } from "./helpers";
import { addDays, db, promotionCase, testSchool, today, type TestSchool } from "./test-school";

/** Exams published before they kept their own passing percentage: today's setting must never decide them. */
test.describe.configure({ mode: "serial" });
const CLASSES = [[1, ["A"], 30], [2, ["A"], 30]] as const satisfies Parameters<typeof testSchool>[1];
const GONE = "Original threshold unavailable";
let known: TestSchool, unknown: TestSchool, teacher: string;

test.beforeAll(async () => {
  known = await testSchool("known", CLASSES, { nextYear: true, percent: 40 });
  unknown = await testSchool("unknown", CLASSES, { nextYear: true, percent: 40 });
  teacher = (await unknown.teacher("Maths Teacher", "1A")).email;
  for (const s of [known, unknown]) {
    await s.addStudent("Mid45", "1A", 1, [45, 45]);
    await s.addStudent("High", "1A", 2, [80, 80]);
    await s.addStudent("Under40", "1A", 3, [30, 30]);
  }
});

const setPercent = async (page: Page, percent: string) => {
  await page.goto("/admin/exams/grading");
  await page.locator("#percent").fill(percent);
  await page.getByRole("button", { name: "Save percentage" }).click();
  await expect(page.getByText("Grading settings saved.")).toBeVisible();
};
const publish = async (page: Page, s: TestSchool) => {
  await page.goto(`/admin/exams?exam=${s.exam}`);
  await page.getByRole("button", { name: "Finalize & publish results" }).click();
  await expect(page.getByText("Results published.")).toBeVisible();
};
const recover = () => db.unsafe(readFileSync("db/migrations/0036_recover_exam_policies.sql", "utf8"));
const policy = async (s: TestSchool) => (await db`select pass_percent, pass_source, pass_subject_rule from exams where id = ${s.exam}`)[0];
/** Everything that records an outcome or a placement in the school. */
const records = async (s: TestSchool) => ({
  cases: await db`select to_jsonb(p) - 'evaluated_at' as row from promotion_cases p where school_id = ${s.id} order by id`,
  events: await db`select count(*)::int as n from promotion_events where school_id = ${s.id}`,
  places: await db`select id, student_id, academic_year_id, section_id, status, updated_at::text from student_enrollments where school_id = ${s.id} order by id`,
});
const check = async (page: Page, s: TestSchool) => {
  await page.goto(`/admin/promotions?year=${s.year1}`);
  await page.getByRole("button", { name: "Check promotions" }).click();
  await page.waitForURL(/checked=1/);
};
const card = async (page: Page, s: TestSchool, student: string) => { await page.goto(`/report-cards/${s.exam}/${s.student[student]}`); return page.getByRole("article"); };
const mark = async (page: Page, s: TestSchool, student: string, value: string) => {
  await page.goto(`/admin/exams/sheet?exam=${s.exam}&class=${s.cls[1]}&subject=${s.subject.Mathematics}`);
  await page.locator(`[name=m_${s.student[student]}]`).fill(value);
  await page.getByRole("button", { name: /save/i }).first().click();
  await page.waitForURL(/saved=1/);
};

test("a threshold the records identify is put back once, and the outcome stays after 40% becomes 50%", async ({ page }) => {
  await signIn(page, known.admin.email);
  await publish(page, known);
  await setPercent(page, "50");
  // as if it had been published before exams kept their percentage
  await db`update exams set pass_percent = null, pass_source = null, pass_subject_rule = null where id = ${known.exam}`;
  // the history of the year's percentage alone is enough evidence
  await db`update audit_log set action = 'exam.published_test' where school_id = ${known.id} and action = 'exam.published'`;
  const before = await records(known);
  await recover();
  expect(await policy(known)).toEqual({ pass_percent: 40, pass_source: "year_policy", pass_subject_rule: "review" });
  await recover();
  expect(await db`select details->>'evidence' as evidence from audit_log where school_id = ${known.id} and action = 'exam.policy_recovered'`).toEqual([{ evidence: "history of the year's percentage" }]);
  // and so is the publication's own audit entry
  await db`update exams set pass_percent = null, pass_source = null, pass_subject_rule = null where id = ${known.exam}`;
  await db`update audit_log set action = 'exam.published' where school_id = ${known.id} and action = 'exam.published_test'`;
  await recover();
  expect(await policy(known)).toMatchObject({ pass_percent: 40 });
  await check(page, known);
  expect(await records(known)).toEqual(before);
  await expect(await card(page, known, "Mid45")).toContainText(/Result\s*Pass\s*Passing threshold\s*40%/i);
});

test("an unknown threshold is shown as unavailable, and a new percentage changes nothing", async ({ page, browser }) => {
  const errors = trackErrors(page);
  await signIn(page, unknown.admin.email);
  await publish(page, unknown);
  await db`update exams set pass_percent = null, pass_source = null, pass_subject_rule = null, published_at = ${addDays(today, -3)} where id = ${unknown.exam}`;
  await recover();
  expect(await policy(unknown)).toEqual({ pass_percent: null, pass_source: null, pass_subject_rule: null });
  const before = await records(unknown);
  await setPercent(page, "50");
  expect(await records(unknown)).toEqual(before);
  await check(page, unknown);
  expect(await records(unknown)).toEqual(before);
  expect((await policy(unknown)).pass_percent).toBeNull();
  await expect(page.getByText("Review needed.")).toBeVisible();

  await page.goto(`/admin/exams?exam=${unknown.exam}`);
  await expect(page.getByRole("region", { name: "Pass and fail preview" })).toContainText(GONE);
  await expect(page.getByText(/One published exam has no record of the original passing threshold/)).toBeVisible();
  // the recorded outcome is still on the report card
  await expect(await card(page, unknown, "Mid45")).toContainText(new RegExp(`Result\\s*Pass\\s*Passing threshold\\s*${GONE}`, "i"));
  await expect(await card(page, unknown, "Under40")).toContainText(/Result\s*Not passed/i);
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const t = await ctx.newPage();
  await signIn(t, teacher);
  await t.goto(`/teacher/gradebook?exam=${unknown.exam}`);
  await expect(t.getByText(/^Maximum marks:/)).toContainText(GONE);
  await ctx.close();
  expect(errors).toEqual([]);
});

test("a student without a recorded outcome waits for staff, who must give a reason", async ({ page }) => {
  await unknown.addStudent("Late", "1A", 4, [90, 90]);
  await signIn(page, unknown.admin.email);
  await check(page, unknown);
  const c = await promotionCase(unknown.student.Late);
  expect(c).toMatchObject({ outcome: "review", state: "review", to_section_id: null });
  expect(await db`select 1 from student_enrollments where student_id = ${unknown.student.Late} and academic_year_id = ${unknown.year2}`).toHaveLength(0);
  await expect(await card(page, unknown, "Late")).not.toContainText(/Result\s*(Pass|Not passed)/i);
  await page.goto(`/admin/promotions/${c.id}`);
  await page.locator("#action").selectOption("force");
  await page.locator("#to").selectOption({ index: 1 });
  await page.locator("#reason").fill("Paper register shows a pass");
  await page.getByRole("button", { name: "Force promotion" }).click();
  await expect(page.getByText("What should happen")).toBeVisible(); // the case is settled now
  expect(await promotionCase(unknown.student.Late)).toMatchObject({ state: "promoted", forced: true, decision_reason: "Paper register shows a pass", decided_by: unknown.admin.id });
});

test("a corrected mark flags the student and leaves the outcome and placement for staff", async ({ page }) => {
  await signIn(page, unknown.admin.email);
  const before = await promotionCase(unknown.student.Mid45);
  await mark(page, unknown, "Mid45", "20");
  const after = await promotionCase(unknown.student.Mid45);
  expect(after).toMatchObject({ outcome: "pass", percent: 45, state: "promoted", flag: "result_changed", to_section_id: before.to_section_id, to_enrollment_id: before.to_enrollment_id });
  await expect(await card(page, unknown, "Mid45")).toContainText(/Result\s*Under review/i);
  // a student who had not passed keeps that outcome and is put in front of staff
  await mark(page, unknown, "Under40", "95");
  expect(await promotionCase(unknown.student.Under40)).toMatchObject({ outcome: "fail", state: "review", to_section_id: null });
  // the existing review closes it, with who, when and why
  await page.goto(`/admin/promotions/${after.id}`);
  await expect(page.getByText(/passing threshold this exam was published with is unavailable/).first()).toBeVisible();
  await page.locator("#choice").selectOption("keep");
  await page.locator("#reason").fill("Checked against the paper result");
  await page.getByRole("button", { name: "Save correction" }).click();
  await expect(page.getByText("Kept as it is. The review is closed.")).toBeVisible();
  expect(await promotionCase(unknown.student.Mid45)).toMatchObject({ state: "promoted", flag: null, decided_by: unknown.admin.id });
});

test("withdrawing needs a reason, and publishing again records today's threshold without moving anyone", async ({ page }) => {
  await signIn(page, unknown.admin.email);
  const place = (await promotionCase(unknown.student.Mid45)).to_enrollment_id;
  await page.goto(`/admin/exams?exam=${unknown.exam}`);
  await page.locator("#reason").evaluate((el: HTMLTextAreaElement) => { el.required = false; });
  await page.getByRole("button", { name: "Withdraw results" }).click();
  await expect(page.getByText(/Give a reason of at least 10 characters for withdrawing/)).toBeVisible();
  expect((await db`select status from exams where id = ${unknown.exam}`)[0].status).toBe("published");
  await page.locator("#reason").fill("School board set the threshold to 50%");
  await page.getByRole("button", { name: "Withdraw results" }).click();
  await expect(page.getByRole("region", { name: "Pass and fail preview" })).toContainText("Passing threshold: 50%");
  await publish(page, unknown);
  expect(await policy(unknown)).toMatchObject({ pass_percent: 50, pass_source: "year_policy" });
  expect(await promotionCase(unknown.student.Mid45)).toMatchObject({ outcome: "fail", state: "promoted", flag: "result_changed", to_enrollment_id: place });
  const log = await db`select action, user_id, details->>'reason' as reason, details->>'passPercent' as percent, created_at from audit_log where school_id = ${unknown.id} and action in ('exam.unpublished','exam.published') order by id desc limit 2`;
  expect(log).toMatchObject([{ action: "exam.published", user_id: unknown.admin.id, percent: "50" }, { action: "exam.unpublished", user_id: unknown.admin.id, reason: "School board set the threshold to 50%", percent: null }]);
  await expect(page.getByText(/no record of the original passing threshold/)).toHaveCount(0);
});
