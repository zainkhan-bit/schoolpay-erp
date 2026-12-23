/** Who may open which login, change which salary and keep which access, plus the paper's one maximum for the whole class. */
import { expect, test, type Page } from "@playwright/test";
import { signIn, trackErrors } from "./helpers";
import { addDays, db, testSchool, today, type TestSchool } from "./test-school";

test.describe.configure({ mode: "serial" });
let a: TestSchool, b: TestSchool;
let hr: { id: number; email: string; employee: number };

test.beforeAll(async () => {
  a = await testSchool("access-a", [[6, ["A", "B"], 30]]);
  b = await testSchool("access-b", [[7, ["Z"], 30]]);
  const u = await a.user("Hira Officer", "hr_officer");
  const [e] = await db<{ id: number }[]>`insert into employees (school_id, user_id, employee_no, name, designation, department, email, joined_on, basic_salary, allowances)
    values (${a.id}, ${u.id}, 'EMP-001', 'Hira Officer', 'HR officer', 'Office', ${u.email}, ${addDays(today, -400)}, 90000, 5000) returning id`;
  hr = { ...u, employee: e.id };
});

const save = async (page: Page) => { await page.getByRole("button", { name: "Save employee" }).click(); };

test("the timetable allocation page only opens the school's own sections", async ({ page }) => {
  const errors = trackErrors(page);
  await b.teacher("Foreign Teacher", "7Z");
  await signIn(page, a.admin.email);
  await page.goto(`/admin/timetable/allocation?section=${b.section["7Z"]}`);
  await expect(page.locator("main")).not.toContainText("Foreign Teacher");
  await expect(page.locator("main")).toContainText("Grade 6");
  expect(errors).toEqual([]);
});

test("HR can open everyday logins only, and can't raise their own salary", async ({ page }) => {
  await signIn(page, hr.email);
  await page.goto("/hr/employees/new");
  const roles = () => page.locator("#account_role option").evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value));
  expect(await roles()).toEqual(["", "teacher", "librarian", "transport_manager"]);
  // A request that names the role anyway is refused by the server and saves nothing.
  await page.fill("#name", "Asim Ledger"); await page.fill("#designation", "Clerk"); await page.fill("#department", "Office"); await page.fill("#email", `asim-${a.run}@e2e.test`);
  await page.locator("#account_role").evaluate((el) => { const o = new Option("Accountant", "accountant"); (el as HTMLSelectElement).add(o); (el as HTMLSelectElement).value = "accountant"; });
  await save(page);
  await expect(page.getByText("Only the school admin can create this login.")).toBeVisible();
  expect((await db`select 1 from employees where school_id = ${a.id} and name = 'Asim Ledger'`).length).toBe(0);

  await page.goto(`/hr/employees/${hr.employee}/edit`);
  await page.fill("#basic_salary", "300000");
  await save(page);
  await expect(page.getByText("You can't change your own salary.")).toBeVisible();
  // Their other details stay editable.
  await page.goto(`/hr/employees/${hr.employee}/edit`);
  await page.fill("#phone", "+92 300 1112223");
  await save(page);
  await page.waitForURL(/saved=1/);
  expect((await db`select basic_salary, phone from employees where id = ${hr.employee}`)[0]).toEqual({ basic_salary: 90000, phone: "+92 300 1112223" });
});

test("the school admin can still open an accountant's login", async ({ page }) => {
  await signIn(page, a.admin.email);
  await page.goto("/hr/employees/new");
  await page.fill("#name", "Asim Ledger"); await page.fill("#designation", "Accountant"); await page.fill("#department", "Accounts"); await page.fill("#email", `asim-${a.run}@e2e.test`);
  await page.selectOption("#account_role", "accountant");
  await save(page);
  await page.waitForURL(/saved=1/);
  expect((await db`select u.role::text from employees e join users u on u.id = e.user_id where e.school_id = ${a.id} and e.name = 'Asim Ledger'`)[0]?.role).toBe("accountant");
});

test("withdrawing a student ends the login, the open session and the bus seat", async ({ page, browser }) => {
  const id = await a.addStudent("Waleed", "6A", 1);
  const login = await a.user("Waleed Student", "student");
  await db`update students set user_id = ${login.id} where id = ${id}`;
  const [route] = await db<{ id: number }[]>`insert into routes (school_id, name, code) values (${a.id}, 'Canal Road', 'R-1') returning id`;
  await db`insert into transport_assignments (student_id, route_id) values (${id}, ${route.id})`;
  const s = await (await browser.newContext()).newPage();
  await signIn(s, login.email);
  await signIn(page, a.admin.email);
  await page.goto(`/admin/students/${id}/transfer`);
  await page.selectOption("#kind", "withdrawal");
  await page.fill("#reason", "The family is moving to another city.");
  await page.getByRole("button", { name: "Confirm transfer" }).click();
  await page.waitForURL(/withdrawal=1/);
  const [r] = await db`select s.status, u.status as login, (select count(*)::int from sessions where user_id = u.id) as sessions, (select count(*)::int from transport_assignments where student_id = s.id) as seats
    from students s join users u on u.id = s.user_id where s.id = ${id}`;
  expect(r).toEqual({ status: "transferred", login: "disabled", sessions: 0, seats: 0 });
  await s.goto("/student");
  await expect(s).toHaveURL(/\/session-expired/);
  await s.context().close();
});

test("a teacher can't change the paper's maximum, and the exam office changes it for the whole class", async ({ page, browser }) => {
  const t = await a.teacher("Tariq Maths", "6A");
  const [one, two] = [await a.addStudent("Ali", "6A", 2, [50, 60]), await a.addStudent("Bilal", "6B", 1, [40, 70])];
  await signIn(page, t.email);
  await page.goto(`/teacher/gradebook?exam=${a.exam}`);
  await expect(page.locator("input[name=max_marks]")).not.toBeEditable();
  await page.locator("input[name=max_marks]").evaluate((el) => { (el as HTMLInputElement).readOnly = false; (el as HTMLInputElement).value = "55"; });
  await page.locator(`input[name=m_${one}]`).fill("52");
  await Promise.all([page.waitForURL(/saved/), page.getByRole("button", { name: /Save marks/ }).click()]);
  const marks = (id: number) => db`select marks, max_marks from exam_marks where student_id = ${id} and subject_id = ${a.subject.Mathematics}`;
  expect((await marks(one))[0]).toEqual({ marks: 52, max_marks: 100 });

  const office = await (await browser.newContext()).newPage();
  await signIn(office, a.admin.email);
  await office.goto(`/admin/exams/sheet?exam=${a.exam}&class=${a.cls[6]}&subject=${a.subject.Mathematics}`);
  await office.locator("input[name=max_marks]").first().fill("80");
  await Promise.all([office.waitForURL(/saved/), office.getByRole("button", { name: /Save marks/ }).first().click()]);
  expect([(await marks(one))[0].max_marks, (await marks(two))[0].max_marks]).toEqual([80, 80]);
  // A page address that isn't a number is "not found", not an error.
  await office.goto("/admin/exams/sheet?exam=abc&class=1&subject=1");
  await expect(office.getByRole("heading", { name: /find that page/ })).toBeVisible();
  await office.context().close();
});

test("inviting a person is refused when the plan's staff limit is reached", async ({ page }) => {
  const [plan] = await db<{ id: number }[]>`insert into subscription_plans (name, max_students, max_staff, max_campuses, price_monthly) select ${`Tiny ${b.run}`}, max_students, 1, max_campuses, price_monthly from subscription_plans limit 1 returning id`;
  await db`update schools set plan_id = ${plan.id} where id = ${b.id}`;
  await db`update subscriptions set plan_id = ${plan.id} where school_id = ${b.id}`;
  await signIn(page, b.admin.email);
  await page.goto("/admin/users/invite");
  await page.fill("#name", "One Too Many"); await page.fill("#email", `extra-${b.run}@e2e.test`);
  await page.selectOption("#role", "teacher");
  await page.locator("main form button[type=submit]").last().click();
  await expect(page.getByText("staff limit is reached")).toBeVisible();
  expect((await db`select 1 from users where school_id = ${b.id} and name = 'One Too Many'`).length).toBe(0);
});
