import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { isoDow } from "../src/lib/cover-core";
import { signIn, trackErrors } from "./helpers";
import { addDays, db, testSchool, today, type TestSchool } from "./test-school";

/** Class teachers, section teachers, full-day coverage and substitutes, with clashes and history. */
test.describe.configure({ mode: "serial" });
let s: TestSchool;
const emp: Record<string, number> = {}, login: Record<string, string> = {}, slot: Record<string, number> = {};
const mon = addDays(today, 8 - isoDow(today)); // next Monday
const URL = "/cover/assignments";

test.beforeAll(async () => {
  s = await testSchool("teach", [[1, ["A", "B"], 30], [2, ["A"], 30], [3, ["A", "B"], 30]]);
  for (const name of ["Amna", "Bilal", "Omar", "Sara"]) {
    const u = await s.user(name, "teacher");
    login[name] = u.email;
    [{ id: emp[name] }] = await db<{ id: number }[]>`insert into employees (school_id, user_id, employee_no, name, designation, department, joined_on) values (${s.id}, ${u.id}, ${`E-${name}`}, ${name}, 'Teacher', 'Academics', ${addDays(today, -400)}) returning id`;
  }
  await db`update sections set class_teacher_id = ${emp.Amna} where id = ${s.section["1A"]}`;
  const lessons: [string, number, string][] = [["1A", 1, "Amna"], ["1A", 2, "Bilal"], ["1A", 3, "Sara"], ["1B", 1, "Bilal"], ["1B", 3, "Amna"], ["2A", 1, "Sara"], ["2A", 2, "Amna"]];
  for (const [sec, period, who] of lessons) for (let day = 1; day <= 6; day++) {
    const [r] = await db<{ id: number }[]>`insert into timetable_slots (section_id, day_of_week, period, starts_at, ends_at, subject_id, teacher_id, room) values (${s.section[sec]}, ${day}, ${period}, ${`0${7 + period}:00`}, ${`0${7 + period}:40`}, ${s.subject.Mathematics}, ${emp[who]}, '') returning id`;
    slot[`${sec}-${day}-${period}`] = r.id;
  }
  await s.addStudent("Alpha", "1A", 1);
});
test.afterAll(async () => { await db.end(); });

type Fill = { kind: string; cls?: string; section?: string; teacher: string; replaces?: string; from: string; to?: string; days?: string[]; teaches?: boolean };
async function fill(page: Page, f: Fill) {
  await page.goto(URL);
  await page.getByRole("radio", { name: new RegExp(`^${f.kind}`) }).check();
  if (f.cls) await page.locator("#class_id").selectOption({ label: f.cls });
  if (f.section) await page.locator("#section_id").selectOption({ label: f.section });
  await page.locator("#employee_id").selectOption({ label: f.teacher });
  if (f.replaces) await page.locator("#replaces_id").selectOption({ label: f.replaces });
  await page.locator("#starts_on").fill(f.from);
  if (f.to) await page.locator("#ends_on").fill(f.to);
  if (f.teaches) await page.getByLabel(/Also teaches every/).check();
  if (f.days) { await page.getByLabel(/Only on some weekdays/).check(); for (const d of f.days) await page.getByLabel(d, { exact: true }).check(); }
  await page.getByRole("button", { name: "Check for clashes" }).click();
}
const preview = (page: Page) => page.getByRole("region", { name: "Check before saving" });
const save = (page: Page) => page.getByRole("button", { name: "Save assignment" }).click();
const covers = (name: string) => db<{ on_date: string; slot_id: number }[]>`select on_date::text, slot_id from cover_assignments where cover_teacher_id = ${emp[name]} order by on_date, slot_id`;
async function who(page: Page, on: string, section: string) {
  await page.goto(`${URL}?on=${on}`);
  return page.getByRole("region", { name: "Responsible teachers" }).getByRole("listitem").filter({ hasText: section });
}

test("a teacher for the whole class, and another for one section and date range", async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page, s.admin.email);
  await expect(await who(page, today, "Grade 1A")).toContainText("Amna");
  await fill(page, { kind: "Class teacher", cls: "Grade 1", teacher: "Sara", from: today });
  // the section's own teacher is shown before being replaced
  await expect(preview(page)).toContainText("Amna is section teacher for Grade 1A");
  await expect(preview(page)).toContainText("No timetable periods are reserved");
  await save(page);
  await expect(page.getByText("Make another assignment")).toHaveCount(0);
  await page.getByLabel(/Replace for these dates/).check();
  await save(page);
  await expect(page.getByText(/Sara is class teacher for Grade 1 \(all sections\)/)).toBeVisible();
  for (const sec of ["Grade 1A", "Grade 1B"]) await expect(await who(page, today, sec)).toContainText("Sara");
  expect(await covers("Sara")).toHaveLength(0);

  await fill(page, { kind: "Section teacher", cls: "Grade 1", section: "Grade 1B", teacher: "Omar", from: mon, to: addDays(mon, 5) });
  await expect(preview(page)).toBeVisible();
  await save(page);
  await expect(page.getByText(/Omar is section teacher for Grade 1B/)).toBeVisible();
  await expect(await who(page, mon, "Grade 1B")).toContainText("Omar");
  await expect(await who(page, addDays(mon, 7), "Grade 1B")).toContainText("Sara");
  await expect(await who(page, mon, "Grade 1A")).toContainText("Sara");

  // the same request again changes nothing
  await fill(page, { kind: "Section teacher", cls: "Grade 1", section: "Grade 1B", teacher: "Omar", from: mon, to: addDays(mon, 5) });
  await expect(page.getByText("This assignment is already saved.")).toBeVisible();
  expect(await db`select 1 from teacher_assignments where section_id = ${s.section["1B"]}`).toHaveLength(1);

  // the section page and its register show the same teacher
  await page.goto(`/admin/academics/sections/${s.section["1A"]}`);
  await expect(page.getByLabel("Class teacher")).toContainText("Sara (whole class)");
  await expect(page.getByRole("region", { name: "Teacher history" })).toContainText("Amna");
  await page.goto(`/admin/attendance?section=${s.section["1A"]}`);
  await expect(page.getByText(/Class teacher: Sara|Sara · /).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("a standing teacher replaced for a few weeks comes back, and the section page sets one from today", async ({ page }) => {
  await signIn(page, s.admin.email);
  await page.goto(`/admin/academics/sections/${s.section["3A"]}`);
  await page.getByLabel("Class teacher").selectOption(String(emp.Bilal));
  await page.getByRole("button", { name: "Save section" }).click();
  await page.waitForURL(/saved=1/);
  await fill(page, { kind: "Section teacher", cls: "Grade 3", section: "Grade 3A", teacher: "Omar", from: mon, to: addDays(mon, 2) });
  await page.getByLabel(/Replace for these dates/).check();
  await save(page);
  await expect(page.getByText(/Omar is section teacher for Grade 3A/)).toBeVisible();
  await expect(await who(page, today, "Grade 3A")).toContainText(isoDow(today) === 7 ? "" : "Bilal");
  await expect(await who(page, addDays(mon, 2), "Grade 3A")).toContainText("Omar");
  await expect(await who(page, addDays(mon, 3), "Grade 3A")).toContainText("Bilal");
});

test("full-day coverage shows each clash and never books a teacher twice", async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page, s.admin.email);
  await fill(page, { kind: "Full-day coverage", cls: "Grade 1", section: "Grade 1A", teacher: "Bilal", from: mon, to: mon });
  const p = preview(page);
  await expect(p).toContainText("1 timetable clash");
  await expect(p.getByRole("list", { name: "Timetable clashes" })).toContainText(/period 1, Grade 1A: teaches Grade 1B Mathematics/);
  await expect(p).toContainText("1 school day, 1 lesson to reserve");
  await save(page);
  await expect(p).toBeVisible();
  expect(await covers("Bilal")).toHaveLength(0);
  await page.getByLabel(/Leave these periods as they are/).check();
  await save(page);
  await expect(page.getByText(/1 lessons reserved, 1 left as they were/)).toBeVisible();
  expect(await covers("Bilal")).toEqual([{ on_date: mon, slot_id: slot["1A-1-3"] }]);
  const row = await who(page, mon, "Grade 1A");
  await expect(row).toContainText("Bilal");
  await expect(row).toContainText("for Sara");
  await expect(row).toContainText("P3 Bilal");

  // a second full-day teacher for the same section and day is refused
  await fill(page, { kind: "Full-day coverage", cls: "Grade 1", section: "Grade 1A", teacher: "Omar", from: mon, to: mon });
  await expect(page.getByText(/Bilal is full-day coverage for Grade 1A/)).toBeVisible();
  // whole-class coverage: one teacher can't be in two sections in the same period
  await fill(page, { kind: "Full-day coverage", cls: "Grade 1", teacher: "Omar", from: addDays(mon, 1), to: addDays(mon, 1) });
  await expect(preview(page)).toContainText("would be in Grade 1A at the same time");

  // both timetables show the cover in that week only
  await page.goto(`/admin/timetable?view=class&section=${s.section["1A"]}&week=${mon}`);
  await expect(page.getByRole("region", { name: /Weekly timetable/ })).toContainText("Covered by Bilal");
  await page.goto(`/admin/timetable?view=class&section=${s.section["1A"]}&week=${addDays(mon, 7)}`);
  await expect(page.getByRole("region", { name: /Weekly timetable/ })).not.toContainText("Covered by");
  await page.context().clearCookies();
  await signIn(page, login.Bilal);
  await page.goto(`/teacher/timetable?week=${mon}`);
  await expect(page.getByRole("region", { name: /Weekly timetable/ })).toContainText("Cover for Sara");
  await expect(page.getByRole("region", { name: "My assignments" })).toContainText("Full-day coverage");
  expect(errors).toEqual([]);

  // the database refuses it too, whichever screen asks
  await expect(db`insert into cover_assignments (school_id, slot_id, on_date, cover_teacher_id) values (${s.id}, ${slot["1B-1-3"]}, ${mon}, ${emp.Bilal})`.execute()).rejects.toThrow(/already covers another lesson/);
});

test("recurring days skip holidays and follow timetable changes", async ({ page }) => {
  await signIn(page, s.admin.email);
  await db`insert into calendar_events (school_id, title, owner, starts_at, ends_at, all_day, kind) values (${s.id}, 'Closed day', 'Office', ${`${addDays(mon, 7)}T00:00:00+05:00`}, ${`${addDays(mon, 7)}T23:59:00+05:00`}, true, 'holiday')`;
  await fill(page, { kind: "Full-day coverage", cls: "Grade 2", section: "Grade 2A", teacher: "Omar", from: mon, to: addDays(mon, 14), days: ["Mon"] });
  await expect(preview(page)).toContainText("2 school days, 4 lessons to reserve");
  await expect(preview(page)).toContainText("No timetable clashes");
  await save(page);
  await expect(page.getByText(/4 lessons reserved/)).toBeVisible();
  expect((await covers("Omar")).map((c) => c.on_date)).toEqual([mon, mon, addDays(mon, 14), addDays(mon, 14)]);

  // one lesson becomes Omar's own: nothing to cover there any more; handing it back books it again
  const edit = async (teacher: string) => {
    await page.goto(`/admin/timetable?view=class&section=${s.section["2A"]}&day=1&edit=${slot["2A-1-2"]}`);
    await page.locator("#teacher_id").selectOption(String(emp[teacher]));
    await page.getByRole("button", { name: "Save period" }).click();
    await page.waitForURL(/saved=1/);
  };
  await edit("Omar");
  expect(await covers("Omar")).toHaveLength(2);
  await edit("Amna");
  expect(await covers("Omar")).toHaveLength(4);
  // the holiday is removed from the calendar, so that Monday is covered too
  await page.goto(`/calendar?m=${addDays(mon, 7).slice(0, 7)}&edit=${(await db<{ id: number }[]>`select id from calendar_events where school_id = ${s.id}`)[0].id}`);
  await page.locator("#kind").selectOption({ index: (await page.locator("#kind option").evaluateAll((o) => o.findIndex((x) => (x as HTMLOptionElement).value !== "holiday"))) });
  await page.getByRole("button", { name: /Save/ }).first().click();
  await page.waitForURL(/saved=1/);
  expect(await covers("Omar")).toHaveLength(6);
});

test("a substitute works with the class only while covering, then the regular teacher resumes", async ({ page }) => {
  test.skip(isoDow(today) === 7, "no school day today");
  const errors = trackErrors(page);
  const last = isoDow(today) === 6 ? addDays(today, 2) : addDays(today, 1), after = isoDow(last) === 6 ? addDays(last, 2) : addDays(last, 1);
  await signIn(page, s.admin.email);
  await fill(page, { kind: "Temporary substitute", teacher: "Omar", replaces: "Sara", from: today, to: last });
  await expect(preview(page)).toContainText("2 school days");
  if (await preview(page).getByLabel(/Leave these periods/).count()) await page.getByLabel(/Leave these periods/).check();
  await save(page);
  await expect(page.getByText(/Omar is substitute for All lessons of Sara/)).toBeVisible();
  await expect(await who(page, today, "Grade 1A")).toContainText("for Sara");
  await expect(await who(page, last, "Grade 1A")).toContainText("Omar");
  await expect(await who(page, addDays(after, after === mon ? 1 : 0), "Grade 1A")).toContainText("Sara");

  // Omar can take today's register, but not one from before the coverage
  const omar = await (await page.context().browser()!.newContext({ baseURL: test.info().project.use.baseURL })).newPage();
  await signIn(omar, login.Omar);
  await omar.goto(`/teacher/attendance?section=${s.section["1A"]}`);
  await expect(omar.getByText("Class teacher: Omar (for Sara)")).toBeVisible();
  await omar.getByRole("button", { name: "Mark unmarked present" }).click();
  await omar.getByRole("button", { name: /Save/ }).first().click();
  await expect(omar.getByText(/Attendance saved for 1 student/)).toBeVisible();
  await omar.goto(`/teacher/attendance?section=${s.section["1A"]}&date=${addDays(today, -1)}`);
  await omar.getByRole("button", { name: "Mark unmarked present" }).click();
  await omar.getByRole("button", { name: /Save/ }).first().click();
  await expect(omar.getByText("You cover this section on other days, not this one.")).toBeVisible();

  // ended early: later lessons go back, the history stays
  await page.goto(URL);
  const row = page.getByRole("row").filter({ hasText: "Substitute for Sara" });
  await row.locator("summary").click();
  await row.getByLabel("Reason").fill("Sara is back");
  await row.getByRole("button", { name: "End assignment" }).click();
  await expect(page.getByText(/The regular teacher is responsible after that/)).toBeVisible();
  expect((await covers("Omar")).filter((c) => c.on_date === last && c.on_date !== mon)).toHaveLength(0);
  expect((await covers("Omar")).filter((c) => c.on_date === today).length).toBeGreaterThan(0);
  await expect(await who(page, today, "Grade 1A")).toContainText("Omar");
  if (last !== mon) await expect(await who(page, last, "Grade 1A")).not.toContainText("Omar");
  const [audit] = await db<{ n: number }[]>`select count(*)::int as n from audit_log where school_id = ${s.id} and action = 'assignment.ended'`;
  expect(audit.n).toBe(1);
  expect(errors).toEqual([]);
});

test("cancelled plans stay in the history, and other schools and roles are kept out", async ({ page }) => {
  await signIn(page, s.admin.email);
  await page.goto(`${URL}?view=upcoming`);
  const row = page.getByRole("row").filter({ hasText: "Grade 2A" });
  await row.locator("summary").click();
  await row.getByRole("button", { name: "Cancel assignment" }).click();
  await expect(page.getByText("Assignment cancelled.")).toBeVisible();
  expect((await covers("Omar")).filter((c) => c.on_date >= mon && c.slot_id === slot["2A-1-2"])).toHaveLength(0);
  await page.goto(`${URL}?view=ended`);
  await expect(page.getByRole("row").filter({ hasText: "Grade 2A" })).toContainText("Cancelled");

  // another school's section and teacher are refused
  const [other] = await db<{ id: number; emp: number }[]>`select se.id, (select id from employees where school_id = 1 and status = 'active' limit 1) as emp from sections se join classes c on c.id = se.class_id where c.school_id = 1 limit 1`;
  await page.goto(URL);
  await page.getByRole("radio", { name: /^Section teacher/ }).check();
  await page.locator("#class_id").selectOption({ label: "Grade 2" });
  await page.locator("#section_id option").nth(1).evaluate((o, v) => { (o as HTMLOptionElement).value = v; }, String(other.id));
  await page.locator("#section_id").selectOption({ index: 1 });
  await page.locator("#employee_id").selectOption({ label: "Sara" });
  await page.getByRole("button", { name: "Check for clashes" }).click();
  await expect(page.getByText("Choose a class, section and teacher of this school.")).toBeVisible();
  expect(await db`select 1 from teacher_assignments where section_id = ${other.id} and created_by = ${s.admin.id}`).toHaveLength(0);

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await fill(page, { kind: "Full-day coverage", cls: "Grade 1", section: "Grade 1A", teacher: "Bilal", from: addDays(mon, 1), to: addDays(mon, 1) });
    await expect(preview(page)).toContainText("timetable clash");
    await page.waitForTimeout(500);
    expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.goto(`/admin/academics/sections/${s.section["1A"]}`);
    expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await page.context().clearCookies();
  await signIn(page, login.Sara);
  await page.goto(URL);
  await expect(page).not.toHaveURL(/assignments/);
});
