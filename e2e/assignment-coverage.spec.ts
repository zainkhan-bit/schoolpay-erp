import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { isoDow } from "../src/lib/cover-core";
import { signIn, trackErrors } from "./helpers";
import { addDays, db, testSchool, today, type TestSchool } from "./test-school";

/** What an assignment really covers, period by period, and filling the gaps. */
test.describe.configure({ mode: "serial" });
let s: TestSchool, monday = 0, dana = 0;
const emp: Record<string, number> = {}, slot: Record<string, number> = {};
const mon = addDays(today, 8 - isoDow(today)), tue = addDays(mon, 1), sat = addDays(mon, 5), next = addDays(mon, 7);

test.beforeAll(async () => {
  s = await testSchool("cover", [[1, ["A", "B"], 30]]);
  for (const name of ["Amna", "Bilal", "Omar", "Sara", "Dana"]) emp[name] = (await s.teacher(name)).employee;
  // Omar's own lesson in 1B clashes with 1A period 2. Saturday has no lessons.
  for (const [sec, period, who] of [["1A", 1, "Amna"], ["1A", 2, "Bilal"], ["1A", 3, "Sara"], ["1B", 2, "Omar"]] as const) for (let day = 1; day <= 5; day++)
    [{ id: slot[`${sec}-${day}-${period}`] }] = await db<{ id: number }[]>`insert into timetable_slots (section_id, day_of_week, period, starts_at, ends_at, subject_id, teacher_id, room) values (${s.section[sec]}, ${day}, ${period}, ${`0${7 + period}:00`}, ${`0${7 + period}:40`}, ${s.subject.Mathematics}, ${emp[who]}, '') returning id`;
});

async function assign(page: Page, teacher: string, from: string, to = from, weekday?: string) {
  await page.goto("/cover/assignments");
  await page.getByRole("radio", { name: /^Full-day coverage/ }).check();
  await page.locator("#class_id").selectOption({ label: "Grade 1" });
  await page.locator("#section_id").selectOption({ label: "Grade 1A" });
  await page.locator("#employee_id").selectOption({ label: teacher });
  await page.locator("#starts_on").fill(from);
  await page.locator("#ends_on").fill(to);
  if (weekday) { await page.getByLabel(/Only on some weekdays/).check(); await page.getByLabel(weekday, { exact: true }).check(); }
  await page.getByRole("button", { name: "Check for clashes" }).click();
  await expect(page.getByRole("region", { name: "Check before saving" })).toBeVisible();
  const clash = page.getByLabel(/Leave these periods as they are/);
  if (await clash.count()) await clash.check();
  await page.getByRole("button", { name: "Save assignment" }).click();
}
const row = (page: Page, date: string, period: number) => page.getByRole("region", { name: new RegExp(`^Periods on .*${Number(date.slice(8))} `) }).getByRole("row").filter({ hasText: `P${period} ·` });
const open = (page: Page, id: number, week: string) => page.goto(`/cover/assignments/${id}?week=${week}`);
const pick = async (page: Page, date: string, teacher: string) => {
  const select = row(page, date, 2).getByLabel("Substitute for period 2, Grade 1 A");
  await select.selectOption(await select.locator("option").filter({ hasText: teacher }).getAttribute("value"));
  await row(page, date, 2).getByRole("button", { name: "Assign" }).click();
};
const booked = (date: string) => db<{ cover_teacher_id: number; assignment_id: number | null }[]>`select cover_teacher_id, assignment_id from cover_assignments where slot_id = ${slot["1A-1-2"]} and on_date = ${date}`;

test("full coverage, and a day without lessons, are said plainly after saving", async ({ page }) => {
  await signIn(page, s.admin.email);
  await assign(page, "Dana", tue);
  await expect(page.getByText("Fully covered: all 3 planned periods have a teacher.")).toBeVisible();
  await page.getByRole("link", { name: "See the periods" }).click();
  await expect(row(page, tue, 2)).toContainText("Dana");
  await expect(page.getByText("Full day covered")).toBeVisible();
  dana = Number(page.url().match(/assignments\/(\d+)/)![1]);
  await assign(page, "Dana", sat);
  await expect(page.getByText("No lessons are scheduled on these days, so there is nothing to cover.")).toBeVisible();
  await page.getByRole("link", { name: "See the periods" }).click();
  await expect(page.getByText("No lessons are scheduled on this day.")).toBeVisible();
  await page.goto("/cover/assignments?view=upcoming");
  await expect(page.getByRole("row").filter({ hasText: "No lessons scheduled" })).toHaveCount(1);
  await expect(page.getByRole("row").filter({ hasText: "Fully covered" })).toHaveCount(1);
});

test("a clash leaves periods uncovered, with the reason, on every relevant screen", async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page, s.admin.email);
  await assign(page, "Omar", mon, addDays(mon, 14), "Mon");
  await expect(page.getByText("Partly covered: 3 of 9 periods still need a teacher.")).toBeVisible();
  await page.getByRole("link", { name: "See and resolve the periods" }).click();
  await expect(row(page, mon, 1)).toContainText("Omar");
  await expect(row(page, mon, 2)).toContainText("Uncovered");
  await expect(row(page, mon, 2)).toContainText("Grade 1A");
  await expect(row(page, mon, 2)).toContainText("Omar teaches Grade 1B Mathematics");
  monday = Number(page.url().match(/assignments\/(\d+)/)![1]);
  await page.goto("/cover/assignments?view=upcoming");
  await expect(page.getByRole("row").filter({ hasText: "Omar" })).toContainText("3 uncovered");
  await page.goto(`/cover?date=${mon}`);
  await expect(page.getByText("Omar teaches Grade 1B Mathematics")).toBeVisible();
  await page.goto(`/admin/timetable?view=class&section=${s.section["1A"]}&week=${mon}`);
  const gap = page.getByRole("region", { name: /Weekly timetable/ }).getByRole("link", { name: /Needs a teacher/ });
  await expect(gap).toHaveCount(1);
  await gap.click();
  await expect(page).toHaveURL(`/cover/assignments/${monday}?week=${mon}`);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  expect(errors).toEqual([]);
});

test("a skipped period is filled by hand, and the teacher can't be booked twice", async ({ page }) => {
  await signIn(page, s.admin.email);
  await open(page, monday, mon);
  // Dana is given another lesson in that period after the page was opened
  await db`insert into cover_assignments (school_id, slot_id, on_date, cover_teacher_id) values (${s.id}, ${slot["1B-1-2"]}, ${mon}, ${emp.Dana})`;
  await pick(page, mon, "Dana");
  await expect(page.getByText(/That teacher is not free in this period any more/)).toBeVisible();
  expect(await booked(mon)).toHaveLength(0);
  await db`delete from cover_assignments where slot_id = ${slot["1B-1-2"]} and on_date = ${mon}`;
  await open(page, monday, mon);
  await pick(page, mon, "Dana");
  await expect(page.getByText("Teacher assigned and notified.")).toBeVisible();
  await expect(row(page, mon, 2)).toContainText("Dana");
  await expect(page.getByText("Partly covered: 2 of 9 periods still need a teacher.")).toBeVisible();
  expect(await booked(mon)).toEqual([{ cover_teacher_id: emp.Dana, assignment_id: null }]);
  await page.goto(`/admin/timetable?view=class&section=${s.section["1A"]}&week=${mon}`);
  await expect(page.getByRole("region", { name: /Weekly timetable/ })).toContainText("Covered by Dana");
  await expect(page.getByRole("link", { name: /Needs a teacher/ })).toHaveCount(0);

  // two people fill the same period at once: one booking, and the second is told
  await open(page, monday, next);
  const other = await page.context().newPage();
  await open(other, monday, next);
  await Promise.all([pick(page, next, "Dana"), pick(other, next, "Amna")]);
  await expect.poll(async () => (await booked(next)).length).toBe(1);
  await Promise.all([page, other].map((p) => p.waitForURL(/(assigned=1|error=(busy|missing))/)));
  expect([page, other].filter((p) => p.url().includes("assigned=1"))).toHaveLength(1);
  await other.close();

  // taken away again, the period is open again; the regular teacher can also keep it
  await open(page, monday, next);
  await row(page, next, 2).getByRole("button", { name: /^Remove/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(row(page, next, 2)).toContainText("Uncovered");
  await pick(page, next, "Bilal (regular teacher)");
  await page.waitForURL(/assigned=1/);
  await expect(row(page, next, 2)).toContainText("Bilal (regular teacher)");
  await page.goto(`/admin/timetable?view=class&section=${s.section["1A"]}&week=${next}`);
  await expect(page.getByRole("region", { name: /Weekly timetable/ })).not.toContainText("Covered by Bilal");
});

test("a recurring assignment stays right after timetable changes, leave and removed lessons", async ({ page }) => {
  await signIn(page, s.admin.email);
  const [before] = await db`select created_at, created_by, starts_on, ends_on from teacher_assignments where id = ${monday}`;
  const last = addDays(mon, 14);
  const edit = async (teacher: string) => {
    await page.goto(`/admin/timetable?view=class&section=${s.section["1B"]}&day=1&edit=${slot["1B-1-2"]}`);
    await page.locator("#teacher_id").selectOption(String(emp[teacher]));
    await page.getByRole("button", { name: "Save period" }).click();
    await page.waitForURL(/saved=1/);
  };
  // Omar's own lesson goes to Sara, so he can take the period; cover arranged by hand stays
  await edit("Sara");
  await open(page, monday, last);
  await expect(row(page, last, 2)).toContainText("Omar");
  await expect(page.getByText("Fully covered: all 9 planned periods have a teacher, 2 of them someone else.")).toBeVisible();
  expect(await booked(mon)).toEqual([{ cover_teacher_id: emp.Dana, assignment_id: null }]);
  // Dana now teaches at that time, so the cover arranged by hand no longer holds
  await edit("Dana");
  await open(page, monday, mon);
  await expect(row(page, mon, 2)).toContainText("Dana teaches Grade 1B Mathematics");
  await pick(page, mon, "Amna");
  await page.waitForURL(/assigned=1/);
  await expect(row(page, mon, 2)).toContainText("Amna");
  expect(await booked(mon)).toEqual([{ cover_teacher_id: emp.Amna, assignment_id: null }]);
  await edit("Omar");
  await open(page, monday, last);
  await expect(row(page, last, 2)).toContainText("Omar teaches Grade 1B Mathematics");

  // a lesson staff take off the assignment stays off, and Omar can take it back
  await row(page, last, 1).getByRole("button", { name: /^Remove/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(row(page, last, 1)).toContainText("Taken off this assignment by staff");
  await edit("Omar");
  await open(page, monday, last);
  await expect(row(page, last, 1)).toContainText("Taken off this assignment by staff");
  const select = row(page, last, 1).getByLabel("Substitute for period 1, Grade 1 A");
  await select.selectOption(String(emp.Omar));
  await row(page, last, 1).getByRole("button", { name: "Assign" }).click();
  await expect(row(page, last, 1).getByText("Uncovered", { exact: true })).toHaveCount(0);
  expect((await db`select skips from teacher_assignments where id = ${monday}`)[0].skips).toEqual([]);

  // approved leave shows at once
  await db`insert into leave_requests (school_id, employee_id, kind, from_date, to_date, status) values (${s.id}, ${emp.Amna}, 'sick', ${mon}, ${mon}, 'approved')`;
  await open(page, monday, mon);
  await expect(row(page, mon, 2)).toContainText("Amna is on approved leave");
  expect((await db`select created_at, created_by, starts_on, ends_on from teacher_assignments where id = ${monday}`)[0]).toEqual(before);
});

test("ended and standing assignments say so, and other schools and teachers are kept out", async ({ page }) => {
  await signIn(page, s.admin.email);
  await page.goto("/cover/assignments?view=upcoming");
  const r = page.getByRole("row").filter({ hasText: "Omar" });
  await r.locator("summary").click();
  await r.getByRole("button", { name: "Cancel assignment" }).click();
  await expect(page.getByText("Assignment cancelled.")).toBeVisible();
  await open(page, monday, mon);
  await expect(page.getByText(/This assignment is cancelled/)).toBeVisible();
  await expect(page.getByText("Uncovered", { exact: true })).toHaveCount(0);
  const [role] = await db<{ id: number }[]>`insert into teacher_assignments (school_id, kind, section_id, employee_id, starts_on) values (${s.id}, 'section_teacher', ${s.section["1B"]}, ${emp.Sara}, ${today}) returning id`;
  await page.goto(`/cover/assignments/${role.id}`);
  await expect(page.getByText(/This is a standing role.*no lessons are booked with it/)).toBeVisible();
  await page.context().clearCookies();
  await signIn(page, "admin@cedar.edu.pk");
  await page.goto(`/cover/assignments/${dana}`);
  await expect(page.getByRole("heading", { name: /couldn’t find that page/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Full-day coverage/ })).toHaveCount(0);
  await page.context().clearCookies();
  await signIn(page, (await db<{ email: string }[]>`select u.email from users u join employees e on e.user_id = u.id where e.id = ${emp.Sara}`)[0].email);
  await page.goto(`/cover/assignments/${dana}`);
  await expect(page).not.toHaveURL(/assignments/);
});
