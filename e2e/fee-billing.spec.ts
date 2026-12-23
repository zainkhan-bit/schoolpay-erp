/** What an invoice run bills: monthly heads and the bus each month, term, yearly and one-time heads once, and nothing twice. */
import { expect, test, type Page } from "@playwright/test";
import { signIn, trackErrors } from "./helpers";
import { addDays, db, testSchool, today, type TestSchool } from "./test-school";

test.describe.configure({ mode: "serial" });
let s: TestSchool, page: Page, old: number, fresh: number;
const shift = (n: number) => { const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const lines = async (student: number) => (await db<{ line: string }[]>`select i.period || ': ' || l.description || ' ' || l.amount::int as line from invoice_lines l join invoices i on i.id = l.invoice_id where i.student_id = ${student} and i.status <> 'void' order by i.id, l.id`).map((r) => r.line);
const name = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const run = async (m: string, url = /generated=\d+/, off: string[] = []) => {
  await page.goto("/accountant/invoices");
  await page.fill("#month", m);
  for (const k of off) await page.uncheck(`input[name=kinds][value=${k}]`);
  await Promise.all([page.waitForURL(url), page.getByRole("button", { name: "Generate invoices" }).click()]);
};

test.beforeAll(async ({ browser }) => {
  s = await testSchool("fees", [[6, ["A"], 30]]);
  // The year starts this month: three terms of four months.
  await db`update academic_years set starts_on = ${`${shift(0)}-01`}, ends_on = ${addDays(`${shift(12)}-01`, -1)}, terms = 'Three terms' where id = ${s.year1}`;
  for (const [n, a, f] of [["Tuition fee", 5000, "monthly"], ["Examination fee", 1500, "termly"], ["Annual charges", 6000, "yearly"], ["Admission fee", 10000, "once"]] as const)
    await db`insert into fee_structures (school_id, class_id, name, amount, frequency) values (${s.id}, ${s.cls[6]}, ${n}, ${a}, ${f})`;
  old = await s.addStudent("Old", "6A", 1); fresh = await s.addStudent("Fresh", "6A", 2);
  await db`update students set joined_on = ${today} where id = ${fresh}`;
  await db`insert into concessions (school_id, student_id, kind, percent, reason, status) values (${s.id}, ${old}, 'merit', 10, 'Top of the class', 'approved')`;
  const [r] = await db<{ id: number }[]>`insert into routes (school_id, code, name, monthly_fee) values (${s.id}, 'R-1', 'Canal Road', 3000) returning id`;
  await db`insert into transport_assignments (student_id, route_id, starts_on) values (${old}, ${r.id}, ${addDays(today, -60)})`;
  page = await (await browser.newContext()).newPage();
  await signIn(page, s.admin.email);
});
test.afterAll(() => page.context().close());

test("the preview shows every kind of fee and bills nothing", async () => {
  const errors = trackErrors(page);
  await page.goto("/accountant/invoices");
  await page.fill("#month", shift(0));
  await Promise.all([page.waitForURL(/preview=/), page.getByRole("button", { name: "Preview" }).click()]);
  // 2 x (5,000 + 1,500 + 6,000) + 10,000 + 3,000 - 10% of one tuition fee
  await expect(page.getByTestId("invoice-preview")).toContainText("2 invoices");
  for (const t of ["37,500", "Term fees, term 1", "Yearly fees", "One-time fees", "Transport", "Concessions"]) await expect(page.getByTestId("invoice-preview")).toContainText(t);
  expect((await db`select count(*)::int as n from invoices where school_id = ${s.id}`)[0].n).toBe(0);
  expect(errors).toEqual([]);
});

test("each head is billed in its own time, once", async () => {
  await run(shift(0));
  const now = name(shift(0)), next = name(shift(1)), term2 = name(shift(4));
  expect(await lines(old)).toEqual([`${now}: Tuition fee 5000`, `${now}: Examination fee 1500`, `${now}: Annual charges 6000`, `${now}: Transport · Canal Road 3000`]);
  expect(await lines(fresh)).toEqual([`${now}: Tuition fee 5000`, `${now}: Examination fee 1500`, `${now}: Annual charges 6000`, `${now}: Admission fee 10000`]);
  expect((await db`select amount, discount from invoices where student_id = ${old}`)[0]).toEqual({ amount: 15500, discount: 500 });
  await run(shift(0), /error=exists/);
  await run(shift(1));
  expect((await lines(fresh)).slice(4)).toEqual([`${next}: Tuition fee 5000`]);
  await run(shift(4));
  expect((await lines(fresh)).slice(5)).toEqual([`${term2}: Tuition fee 5000`, `${term2}: Examination fee 1500`]);
});

test("a head left out of a run, or a bus seat given later, is added by the next run without a second bill for the rest", async () => {
  await run(shift(5), /generated=2/, ["transport"]);
  const m = name(shift(5));
  expect((await lines(old)).filter((l) => l.startsWith(m))).toEqual([`${m}: Tuition fee 5000`]);
  await run(shift(5), /generated=1/);
  expect((await lines(old)).filter((l) => l.startsWith(m))).toEqual([`${m}: Tuition fee 5000`, `${m}: Transport · Canal Road 3000`]);
  await run(shift(5), /error=exists/);
});

test("invoices from before are not billed again", async () => {
  const third = await s.addStudent("Earlier", "6A", 3);
  const [i] = await db<{ id: number }[]>`insert into invoices (school_id, student_id, invoice_no, period, issued_on, due_on, amount, status) values (${s.id}, ${third}, ${`OLD-${s.run}`}, ${name(shift(0))}, ${today}, ${today}, 11000, 'unpaid') returning id`;
  for (const [d, a] of [["Tuition fee", 5000], ["Annual charges", 6000]] as const) await db`insert into invoice_lines (invoice_id, description, amount) values (${i.id}, ${d}, ${a})`;
  await run(shift(0), /generated=1/);
  const now = name(shift(0));
  expect(await lines(third)).toEqual([`${now}: Tuition fee 5000`, `${now}: Annual charges 6000`, `${now}: Examination fee 1500`]);
});

test("a school without an academic year still bills its monthly fees", async () => {
  await db`delete from passing_policies where school_id = ${s.id}`;
  const m = shift(30); // no year covers it
  await page.goto(`/accountant/invoices?preview=${m}&kinds=monthly,termly,yearly`);
  await expect(page.getByTestId("invoice-preview")).toContainText("No academic year covers this month");
  await run(m, /generated=3/, ["transport", "once"]);
  expect((await lines(fresh)).filter((l) => l.startsWith(name(m)))).toEqual([`${name(m)}: Tuition fee 5000`]);
});
