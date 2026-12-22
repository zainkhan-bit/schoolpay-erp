import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { signIn, trackErrors } from "./helpers";
import { addDays, db, promotionCase, testSchool, today, type TestSchool } from "./test-school";

/** Changing where one student goes: the next class under Promotions, and the section during the year. */
test.describe.configure({ mode: "serial" });
let s: TestSchool, foreign: number;
const placeOf = (name: string) => db<{ academic_year_id: number; section_id: number; status: string }[]>`select academic_year_id, section_id, status from student_enrollments where student_id = ${s.student[name]} and status <> 'cancelled' order by academic_year_id`;
const live = async (name: string) => (await db<{ section_id: number; roll_no: number }[]>`select section_id, roll_no from students where id = ${s.student[name]}`)[0];
const openCase = async (page: Page, name: string) => page.goto(`/admin/promotions/${(await promotionCase(s.student[name])).id}`);
const sectionPage = (name: string) => `/admin/students/${s.student[name]}/section`;

test.beforeAll(async () => {
  s = await testSchool("place", [[1, ["A", "B", "C"], 30], [2, ["A", "B", "C"], 30], [3, ["A"], 30]], { percent: 40, nextYear: true });
  await db`update sections set capacity = 1 where id in (${s.section["2C"]}, ${s.section["1C"]})`;
  await s.addStudent("Alpha", "1A", 1, [80, 80]);
  await s.addStudent("Bravo", "1A", 2, [85, 85]);
  await s.addStudent("Charlie", "1A", 3, [20, 20]);
  await s.addStudent("Delta", "1B", 1, [70, 70]);
  await s.addStudent("Echo", "1C", 1, [70, 70]); // fills 1C, and 2C once promoted
  await s.addStudent("Golf", "3A", 1, [70, 70]);
  foreign = (await db<{ id: number }[]>`select se.id from sections se join classes c on c.id = se.class_id where c.school_id = 1 and c.grade_level > 1 limit 1`)[0].id;
});
test.afterAll(async () => { await db.end(); });
async function second(browser: Browser) {
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const page = await ctx.newPage();
  await signIn(page, s.admin.email);
  return page;
}
async function choose(page: Page, cls: string, sec: string) {
  await page.getByLabel("What should happen").selectOption("move");
  await page.getByLabel("Class", { exact: true }).selectOption(cls);
  await page.locator("#to").selectOption(String(s.section[sec]));
}
const save = (page: Page) => page.getByRole("button", { name: "Save correction" }).click();

test("one student's destination changes, with the recommendation shown first", async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page, s.admin.email);
  await page.goto(`/admin/exams?exam=${s.exam}`);
  await page.getByRole("button", { name: "Finalize & publish results" }).click();
  await page.waitForURL(/published=1/);
  expect((await promotionCase(s.student.Alpha)).to_section_id).toBe(s.section["2A"]);

  // section only
  await openCase(page, "Alpha");
  await choose(page, "Grade 2", "2B");
  const preview = page.locator("dl[aria-label='Placement before and after']");
  await expect(preview).toContainText("RecommendedGrade 2A");
  await expect(preview).toContainText("Placed nowGrade 2A");
  await expect(preview).toContainText("SelectedGrade 2B (different)");
  await page.getByLabel("Reason (required)").fill("Sibling is in section B");
  await save(page);
  await expect(page.getByText("Moved to Grade 2B for 2091–92.")).toBeVisible();
  expect(await placeOf("Alpha")).toMatchObject([{ section_id: s.section["1A"], status: "active" }, { section_id: s.section["2B"], status: "upcoming" }]);
  // nobody else moved, and this year's class is untouched
  expect((await placeOf("Bravo"))[1].section_id).toBe(s.section["2A"]);
  expect((await live("Alpha")).section_id).toBe(s.section["1A"]);
  await page.reload();
  await expect(page.locator("main")).toContainText("Grade 2A to Grade 2B");
  await expect(page.locator("main")).toContainText("Sibling is in section B");
  await expect(page.locator("main")).toContainText("Office Admin");

  // class and section together
  await openCase(page, "Bravo");
  await choose(page, "Grade 3", "3A");
  await page.getByLabel("Reason (required)").fill("Skips a class after an assessment");
  await save(page);
  await expect(page.getByText("Moved to Grade 3A for 2091–92.")).toBeVisible();
  expect(await promotionCase(s.student.Bravo)).toMatchObject({ state: "promoted", forced: false, to_section_id: s.section["3A"] });
  expect(errors).toEqual([]);
});

test("full and foreign destinations are refused, and so is an edit based on an old view", async ({ page, browser }) => {
  await signIn(page, s.admin.email);
  await openCase(page, "Delta");
  await page.getByLabel("What should happen").selectOption("move");
  await page.getByLabel("Class", { exact: true }).selectOption("Grade 2");
  await expect(page.locator(`#to option[value="${s.section["2C"]}"]`)).toBeDisabled(); // Echo has the only place
  const send = async (id: number, reason: string) => {
    await page.locator("#to").evaluate((el: HTMLSelectElement, v) => { const o = el.querySelector<HTMLOptionElement>("option:not([value=''])")!; o.disabled = false; o.value = String(v); }, id);
    await page.locator("#to").selectOption(String(id), { force: true });
    await page.getByLabel("Reason (required)").fill(reason);
    await save(page);
  };
  await send(foreign, "Trying another school");
  await expect(page.getByText(/Choose a class and section in this school|Choose the class and section/)).toBeVisible();
  await openCase(page, "Delta");
  await page.getByLabel("What should happen").selectOption("move");
  await db`update sections set capacity = 0 where id = ${s.section["2A"]}`; // fills up while the page is open
  await page.locator("#to").selectOption(String(s.section["2A"]));
  await page.getByLabel("Reason (required)").fill("Moved to section A please");
  await save(page);
  await expect(page.getByText(/Grade 2A is full/)).toBeVisible();
  await db`update sections set capacity = 30 where id = ${s.section["2A"]}`;
  expect((await placeOf("Delta"))[1].section_id).toBe(s.section["2B"]);

  // two people edit the same student: the second one sees that it changed
  const other = await second(browser);
  await openCase(page, "Delta"); await openCase(other, "Delta");
  await choose(page, "Grade 2", "2A"); await page.getByLabel("Reason (required)").fill("First editor moves to A"); await save(page);
  await expect(page.getByText("Moved to Grade 2A")).toBeVisible();
  await choose(other, "Grade 3", "3A"); await other.getByLabel("Reason (required)").fill("Second editor moves to 3A"); await save(other);
  await expect(other.getByText("Someone else changed this placement")).toBeVisible();
  expect(await placeOf("Delta")).toMatchObject([{}, { section_id: s.section["2A"] }]);
  await other.context().close();
});

test("going against the result needs force promotion and a reason", async ({ page }) => {
  await signIn(page, s.admin.email);
  await openCase(page, "Charlie");
  await expect(page.locator("main")).toContainText("Grade 1A (repeat)");
  await page.getByLabel("Action", { exact: true }).selectOption("repeat");
  await page.locator("#to").selectOption(String(s.section["1B"]));
  await page.getByRole("button", { name: "Confirm repeat" }).click();
  await expect(page.locator("main")).toContainText("Next classGrade 1B, 2091–92");
  await openCase(page, "Charlie");
  await choose(page, "Grade 2", "2A");
  await expect(page.getByText("This goes against the result: did not pass (20.0%).")).toBeVisible();
  await page.getByLabel("Reason (required)").fill("Principal approved after an interview");
  await save(page);
  await expect(page.getByText("Tick the box to use Force promotion for it.")).toBeVisible();
  expect((await promotionCase(s.student.Charlie)).state).toBe("repeating");
  await page.getByLabel(/Use Force promotion/).check();
  await save(page);
  await expect(page.getByText("Moved to Grade 2A")).toBeVisible();
  expect(await promotionCase(s.student.Charlie)).toMatchObject({ state: "promoted", outcome: "fail", forced: true, decision_reason: "Principal approved after an interview", to_section_id: s.section["2A"] });
});

test("a section move during the year keeps the dates, the records and one enrollment", async ({ page, browser }) => {
  const errors = trackErrors(page);
  const [d1, d2, moveOn] = [addDays(today, -6), addDays(today, -1), addDays(today, -3)];
  const alpha = s.student.Alpha;
  await db`insert into attendance (school_id, student_id, on_date, status) values (${s.id}, ${alpha}, ${d1}, 'absent'), (${s.id}, ${alpha}, ${d2}, 'present')`;
  await db`insert into invoices (school_id, student_id, invoice_no, period, issued_on, due_on, amount, paid, status) values (${s.id}, ${alpha}, ${`PLC-${s.run}`}, 'Fees', ${d1}, ${today}, 5000, 5000, 'paid')`;
  await signIn(page, s.admin.email);
  await page.goto(`/admin/students/${alpha}`);
  await page.getByRole("link", { name: "Change section" }).click();
  await expect(page.locator(`#section_id option[value="${s.section["1C"]}"]`)).toBeDisabled(); // full
  await page.locator("#section_id").selectOption(String(s.section["1B"]));
  await page.locator("#effective_on").fill(moveOn);
  await page.locator("#reason").fill("Balancing the two sections");
  await page.getByRole("button", { name: "Change section" }).click();
  await expect(page.getByText(/already 1 attendance day/)).toBeVisible();
  expect((await live("Alpha")).section_id).toBe(s.section["1A"]);

  // two staff confirm the same move at once: one move, one enrollment
  const other = await second(browser);
  await other.goto(sectionPage("Alpha"));
  await other.locator("#section_id").selectOption(String(s.section["1B"]));
  await other.locator("#effective_on").fill(moveOn);
  await other.locator("#reason").fill("Balancing the two sections");
  await other.getByRole("button", { name: "Change section" }).click();
  await expect(other.getByLabel(/I have read this/)).toBeVisible();
  for (const p of [page, other]) await p.getByLabel(/I have read this/).check();
  await Promise.all([page, other].map((p) => p.getByRole("button", { name: "Change section" }).click()));
  for (const p of [page, other]) await expect(p.getByText(/Moved from Grade 1A to Grade 1B|is already in Grade 1B/)).toBeVisible();
  expect(await live("Alpha")).toEqual({ section_id: s.section["1B"], roll_no: 2 });
  expect(await placeOf("Alpha")).toMatchObject([{ section_id: s.section["1B"], status: "active" }, { section_id: s.section["2B"], status: "upcoming" }]);
  expect([...await db`select section_id, starts_on::text, ends_on::text from enrollment_sections where student_id = ${alpha} order by starts_on`]).toEqual([
    { section_id: s.section["1A"], starts_on: addDays(today, -150), ends_on: addDays(moveOn, -1) }, { section_id: s.section["1B"], starts_on: moveOn, ends_on: null }]);
  const history = [...await db`select effective_on::text, reason, actor_id, from_section_id, to_section_id from enrollment_events where student_id = ${alpha} and event = 'section_changed'`];
  expect(history).toEqual([{ effective_on: moveOn, reason: "Balancing the two sections", actor_id: s.admin.id, from_section_id: s.section["1A"], to_section_id: s.section["1B"] }]);
  await other.context().close();

  // registers follow the date; the exam sat in 1A stays with 1A; money is untouched
  const register = async (sec: string, on: string) => { await page.goto(`/admin/attendance?section=${s.section[sec]}&date=${on}`); return page.locator("main"); };
  await expect(await register("1A", d1)).toContainText("Alpha Tester");
  await expect(await register("1B", d1)).not.toContainText("Alpha Tester");
  await expect(await register("1B", today)).toContainText("Alpha Tester");
  await expect(await register("1A", today)).not.toContainText("Alpha Tester");
  await page.goto(`/admin/exams/sheet?exam=${s.exam}&class=${s.cls[1]}&section=${s.section["1A"]}&subject=${s.subject.English}`);
  await expect(page.locator(`[name=m_${alpha}]`)).toHaveValue("80");
  await page.goto(`/admin/academics/sections/${s.section["1B"]}`);
  await expect(page.locator("main")).toContainText("2/30 students");
  expect((await db`select count(*)::int as n, sum(paid) as paid from invoices where student_id = ${alpha}`)[0]).toEqual({ n: 1, paid: 5000 });
  await page.goto(`/admin/students/${alpha}`);
  await expect(page.locator("#accounts")).toContainText("Balancing the two sections");
  expect(errors).toEqual([]);
});

test("invalid section moves are refused by the server", async ({ page }) => {
  await signIn(page, s.admin.email);
  const attempt = async (value: number, on = today, reason = "A valid enough reason") => {
    await page.goto(sectionPage("Bravo"));
    await page.locator("#section_id").evaluate((el: HTMLSelectElement, v) => { el.options[1].disabled = false; el.options[1].value = String(v); }, value);
    await page.locator("#section_id").selectOption(String(value));
    await page.locator("#effective_on").evaluate((el: HTMLInputElement) => { el.removeAttribute("max"); el.removeAttribute("min"); });
    await page.locator("#effective_on").fill(on);
    await page.locator("#reason").fill(reason);
    await page.getByRole("button", { name: "Change section" }).click();
  };
  await attempt(s.section["2A"]); await expect(page.getByText("Choose another section of the same class.")).toBeVisible();
  await attempt(foreign); await expect(page.getByText("Choose another section of the same class.")).toBeVisible();
  await attempt(s.section["1C"]); await expect(page.getByText(/Grade 1C is full \(1 of 1/)).toBeVisible();
  await attempt(s.section["1B"], addDays(today, 5)); await expect(page.getByText("The date can’t be in the future.")).toBeVisible();
  await attempt(s.section["1B"], addDays(today, -400)); await expect(page.getByText("Choose that date or later.")).toBeVisible();
  expect((await live("Bravo")).section_id).toBe(s.section["1A"]);
  // a student who left can't be moved
  await db`update students set status = 'inactive' where id = ${s.student.Golf}`;
  await page.goto(sectionPage("Golf"));
  await expect(page.getByText("Only an active student enrolled in the current academic year")).toBeVisible();
  // another school's administrator can't open it
  await page.context().clearCookies();
  await signIn(page, "admin@cedar.edu.pk");
  await page.goto(sectionPage("Bravo"));
  await expect(page.locator("#section_id")).toHaveCount(0);
});

test("the placement screens are accessible and fit a phone", async ({ page }) => {
  await signIn(page, s.admin.email);
  for (const path of [sectionPage("Bravo"), `/admin/promotions/${(await promotionCase(s.student.Bravo)).id}`]) for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(path);
    if (path.includes("promotions")) await page.getByLabel("What should happen").selectOption("move");
    expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations.map((v) => `${width} ${v.id} ${v.nodes[0].html.slice(0, 200)}`)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
});
