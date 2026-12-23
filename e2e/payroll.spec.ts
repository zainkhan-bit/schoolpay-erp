/** A month's payroll from draft to payment: its own absences, the school's own deduction, held payslips and approval limits. */
import { expect, test, type Page } from "@playwright/test";
import { signIn, trackErrors } from "./helpers";
import { addDays, db, testSchool, today, type TestSchool } from "./test-school";

test.describe.configure({ mode: "serial" });
let s: TestSchool, admin: Page, ayesha: number, bilal: number, late: number;
const month = today.slice(0, 7), first = `${month}-01`, lastMonth = addDays(first, -1).slice(0, 7);
const name = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const slip = async (employee: number, period: string) => (await db`select p.basic, p.allowances, p.tax, p.absence_days, p.absence_deduction, p.deductions, p.net, p.status from payslips p join payroll_runs r on r.id = p.run_id where p.employee_id = ${employee} and r.period = ${period}`)[0];
const press = (label: string | RegExp, url: RegExp) => Promise.all([admin.waitForURL(url), admin.getByRole("button", { name: label }).first().click()]);

test.beforeAll(async ({ browser }) => {
  s = await testSchool("payroll", [[6, ["A"], 30]]);
  const person = async (n: string, basic: number, joined: string) => (await db<{ id: number }[]>`insert into employees (school_id, employee_no, name, designation, department, joined_on, basic_salary, allowances)
    values (${s.id}, ${`E-${n}`}, ${n}, 'Teacher', 'Academics', ${joined}, ${basic}, 5000) returning id`)[0].id;
  ayesha = await person("Ayesha", 90000, addDays(today, -400)); bilal = await person("Bilal", 60000, addDays(today, -400)); late = await person("Late Joiner", 30000, first);
  // Two days in last month, and none in this one.
  for (const d of [`${lastMonth}-05`, `${lastMonth}-06`]) await db`insert into staff_attendance (school_id, employee_id, on_date, status, source) values (${s.id}, ${ayesha}, ${d}, 'absent', 'manual')`;
  admin = await (await browser.newContext()).newPage();
  await signIn(admin, s.admin.email);
});
test.afterAll(() => admin.context().close());

test("absences are taken from the payroll's own month, once, and nothing else is taken by default", async () => {
  const errors = trackErrors(admin);
  await admin.goto("/admin/payroll");
  await admin.fill("input[name=month]", lastMonth);
  await press("Generate payslips", /generated=1/);
  expect(await slip(ayesha, name(lastMonth))).toEqual({ basic: 90000, allowances: 5000, tax: 0, absence_days: 2, absence_deduction: 6000, deductions: 6000, net: 89000, status: "pending" });
  expect(await slip(bilal, name(lastMonth))).toMatchObject({ deductions: 0, net: 65000 });
  // Someone who joined this month has no payslip for the last one.
  expect(await slip(late, name(lastMonth))).toBeUndefined();
  await admin.goto("/admin/payroll");
  await press("Generate payslips", /generated=1/);
  expect(await slip(ayesha, name(month))).toMatchObject({ absence_days: 0, net: 95000 });
  expect(await slip(late, name(month))).toMatchObject({ net: 35000 });
  expect(errors).toEqual([]);
});

test("a future month and a month that exists are refused", async () => {
  for (const [m, error] of [[addDays(first, 40).slice(0, 7), "up to the current month"], [month, "already exists"]] as const) {
    await admin.goto("/admin/payroll");
    await admin.locator("input[name=month]").evaluate((el, v) => { (el as HTMLInputElement).max = ""; (el as HTMLInputElement).value = v; }, m);
    await press("Generate payslips", /error=/);
    await expect(admin.locator("main")).toContainText(error);
  }
  expect((await db`select count(*)::int as n from payroll_runs where school_id = ${s.id}`)[0].n).toBe(2);
});

test("the school sets its deduction, and a recalculated draft uses it and keeps held slips", async () => {
  const [run] = await db<{ id: number }[]>`select id from payroll_runs where school_id = ${s.id} and period = ${name(lastMonth)}`;
  await admin.goto("/admin/payroll");
  await admin.fill("input[name=percent]", "2.5"); await admin.fill("input[name=label]", "Provident fund");
  await press("Save rules", /rules=1/);
  await admin.goto(`/admin/payroll?run=${run.id}`);
  await admin.locator("form", { has: admin.getByRole("button", { name: "Hold" }) }).filter({ has: admin.locator(`a[href="/payslips/${(await db`select id from payslips where run_id = ${run.id} and employee_id = ${bilal}`)[0].id}"]`) }).getByRole("button", { name: "Hold" }).click();
  await expect(admin.getByText("1 slips held")).toBeVisible();
  await press("Recalculate draft", /recalculated=1/);
  expect(await slip(bilal, name(lastMonth))).toMatchObject({ tax: 1500, net: 63500, status: "held" });
  expect(await slip(ayesha, name(lastMonth))).toMatchObject({ tax: 2250, absence_deduction: 6000, net: 86750, status: "pending" });
  await admin.goto(`/payslips/${(await db`select id from payslips where run_id = ${run.id} and employee_id = ${ayesha}`)[0].id}`);
  await expect(admin.locator("article")).toContainText("Provident fund");
  await expect(admin.locator("article")).toContainText("Absence (2 days)");
});

test("a payslip held during payment is released and paid on its own, once", async () => {
  const [run] = await db<{ id: number }[]>`select id from payroll_runs where school_id = ${s.id} and period = ${name(lastMonth)}`;
  await admin.goto(`/admin/payroll?run=${run.id}`);
  await press("Approve payroll", /approved=1/);
  await press(/Record bank disbursement/, /paid=1/);
  const booked = () => db<{ amount: number }[]>`select b.amount from cash_book b join expenses e on e.id = b.ref_id and b.ref_type = 'expense' where b.school_id = ${s.id} and e.category = 'Salaries' order by b.id`;
  expect((await booked()).map((b) => b.amount)).toEqual([86750]);
  await admin.getByRole("button", { name: "Release" }).click();
  await expect(admin.getByRole("button", { name: "Release" })).toHaveCount(0);
  await press(/^Pay$/, /slip_paid=1/);
  expect((await booked()).map((b) => b.amount)).toEqual([86750, 63500]);
  expect((await slip(bilal, name(lastMonth))).status).toBe("paid");
  await admin.goto(`/admin/payroll?run=${run.id}`);
  await expect(admin.getByRole("button", { name: /^Pay$/ })).toHaveCount(0);
});

test("the school's approval limits decide what an accountant approves alone", async ({ browser }) => {
  await admin.goto("/accountant/expenses");
  await admin.fill("#expense", "1000"); await admin.fill("#concession", "10");
  await press("Save limits", /limits=1/);
  const u = await s.user("Asad Accounts", "accountant"), child = await s.addStudent("Discount", "6A", 9);
  const page = await (await browser.newContext()).newPage();
  await signIn(page, u.email);
  await db`insert into expenses (school_id, category, vendor, description, amount, spent_on, method, status, submitted_by) values (${s.id}, 'Office', 'Paper House', 'Paper', 1500, ${today}, 'cash', 'pending', ${u.id})`;
  await page.goto("/accountant/expenses");
  await Promise.all([page.waitForURL(/error=self/), page.getByRole("button", { name: "Approve" }).click()]);
  await db`update expenses set amount = 900 where school_id = ${s.id} and vendor = 'Paper House'`;
  await page.goto("/accountant/expenses");
  await Promise.all([page.waitForURL(/approved=/), page.getByRole("button", { name: "Approve" }).click()]);
  await Promise.all([page.waitForURL(/paid=/), page.getByRole("button", { name: "Pay" }).click()]);
  expect((await db`select direction, amount, account from cash_book where school_id = ${s.id} and description like 'Office%'`)[0]).toEqual({ direction: "out", amount: 900, account: "cash" });
  await page.goto("/accountant/concessions");
  await expect(page.locator("main")).toContainText("Up to 10% is approved immediately");
  await page.context().close();
  expect(child).toBeGreaterThan(0);
});
