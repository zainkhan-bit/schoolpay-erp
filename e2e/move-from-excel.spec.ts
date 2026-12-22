/** A school moves in from a spreadsheet: check, correct, approve, import, stop half way, go on, and send the same file again. */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import postgres from "postgres";
import { readSpreadsheet, writeXlsx, type OutCell } from "../src/lib/spreadsheet";
import { signIn, trackErrors } from "./helpers";
import { addDays, db, testSchool, today, type TestSchool } from "./test-school";

test.describe.configure({ mode: "serial" });
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const HEAD = ["GR No", "Student Name", "Sex", "DOB", "Class", "Father Name", "Mobile", "Monthly fee", "Dues", "Folio"];
const line = (no: string, name: string, cls: string, father: string, phone: string, dues: OutCell = "", over: { dob?: string; sex?: string } = {}): OutCell[] => [no, name, over.sex ?? "F", over.dob ?? "12/04/2015", cls, father, phone, 5000, dues, `Ledger ${no}`];
const cutover = addDays(today, -3);
let s: TestSchool, money: { email: string };
let admin: Page, accountant: Page, batch = 0;

const file = (rows: OutCell[][], fees: OutCell[][] = [], balances: OutCell[][] = []) => Buffer.from(writeXlsx([{ name: "Class list", rows: [HEAD, ...rows] },
  ...(fees.length ? [{ name: "Fees", rows: [["Class", "Fee head", "Amount", "Frequency"], ...fees] }] : []), ...(balances.length ? [{ name: "Old dues", rows: [["GR No", "Balance"], ...balances] }] : [])]));
async function upload(page: Page, buffer: Buffer, name = "students.xlsx", button = "Upload and check") {
  await page.locator('input[type="file"]').setInputFiles({ name, mimeType: XLSX, buffer });
  await Promise.all([page.waitForURL(/\/move-from-excel\/\d+/), page.getByRole("button", { name: button }).click()]);
  await page.waitForLoadState("networkidle");
  return Number(page.url().match(/move-from-excel\/(\d+)/)![1]);
}
const newPage = async (browser: Browser, email: string) => { const p = await (await browser.newContext()).newPage(); await signIn(p, email); return p; };
const rowState = async (id: number) => Object.fromEntries((await db<{ ref: string; state: string; text: string }[]>`select source_ref as ref, state, (problems || notes)::text as text from import_rows where batch_id = ${id} and source_key <> ''`).map((r) => [r.ref, r]));
const totals = async () => (await db<{ students: number; guardians: number; opening: number; invoices: number }[]>`select (select count(*)::int from students where school_id = ${s.id}) as students, (select count(*)::int from guardians where school_id = ${s.id}) as guardians,
  (select coalesce(sum(amount), 0) from invoices where school_id = ${s.id} and kind = 'opening') as opening, (select count(*)::int from invoices where school_id = ${s.id} and kind = 'opening') as invoices`)[0];
const approve = async (page: Page, id: number, total: string, note = "") => {
  await page.goto(`/move-from-excel/${id}?step=cutover`);
  await page.fill("#cutover_on", cutover);
  await page.fill("#source_total", total);
  if (note) await page.fill("#note", note);
  await page.getByLabel(/I compared this total/).check();
  await page.getByRole("button", { name: "Approve the cutover" }).click();
};

const good = [
  line("G-1", "Sana Tariq", "5A", "Tariq Mehmood", "0300 5551234", 7500), line("G-2", "Ali Tariq", "6 - A", "Tariq Mehmood", "3005551234", "Rs 2,250.50", { sex: "Boy", dob: "2014-02-13" }),
  line("G-3", "Hina Khan", "5A", "Imran Khan", "03015550003"), line("G-4", "Omar Khan", "5A", "Imran Khan", "03015550003", 1000, { sex: "M" }),
  line("G-5", "Zara Shah", "Nursery B", "Bilal Shah", "03025550005", 3000, { dob: "01/06/2021" }),
];
const bad = [line("G-6", "Bad Date", "5A", "Father Six", "03005550006", 400, { dob: "31/02/2015" }), line("G-7", "Two Times", "5A", "Father Seven", "03005550007"), line("G-7", "Two Again", "5A", "Father Seven", "03005550007"), line("G-8", "", "5A", "Father Eight", "12")];

test.beforeAll(async ({ browser }) => {
  s = await testSchool("excel", [[5, ["A"], 30], [6, ["A"], 30]]);
  money = await s.user("Money Person", "accountant");
  await db`insert into students (school_id, admission_no, full_name, gender, section_id, roll_no, joined_on, date_of_birth) values (${s.id}, 'OLD-1', 'Hina Khan', 'female', ${s.section["5A"]}, 1, ${addDays(today, -90)}, '2015-04-12')`;
  admin = await newPage(browser, s.admin.email);
  accountant = await newPage(browser, money.email);
});

test("the templates open, have every column, and can be uploaded", async () => {
  const res = await admin.request.get("/move-from-excel/template");
  expect(res.headers()["content-disposition"]).toContain("schoolpay-move-from-excel.xlsx");
  const [guide] = readSpreadsheet(new Uint8Array(await res.body())); // the other sheets have only headings
  expect(guide.name).toBe("Instructions");
  expect(guide.rows.filter((r) => r[0] === "Students").map((r) => r[1])).toContain("Opening balance");
  expect((await (await admin.request.get("/move-from-excel/template?type=students")).text())).toMatch(/^\ufeff?"?Admission number"?,/);
});

test("the file is checked line by line and nothing is added yet", async () => {
  const errors = trackErrors(admin);
  await admin.goto("/admin/students");
  await admin.getByRole("link", { name: "Move from Excel" }).last().click();
  await admin.waitForURL("**/move-from-excel");
  batch = await upload(admin, file([...good, ...bad], [["Grade 5", "Tuition fee", 5000, "Monthly"], ["Grade 6", "Tuition fee", 5500, "Monthly"], ["Nursery", "Tuition fee", 4000, ""], ["Grade 9", "Tuition fee", 9000, "Monthly"]], [["G-3", 1250], ["G-99", 10]]));
  await expect(admin.getByLabel("Student name (required)")).toHaveValue("Student Name");
  await expect(admin.getByLabel("Opening balance", { exact: true })).toHaveValue("Dues");
  await admin.getByRole("button", { name: "Save and continue" }).click();
  await admin.waitForURL(/step=classes/);
  // 5A and 6 - A are known. The school has no nursery yet.
  const nursery = admin.getByRole("listitem").filter({ hasText: "NURSERY B" });
  await nursery.getByLabel(/^Section for/).selectOption("new");
  await expect(nursery.getByLabel(/^New class name/)).toHaveValue("Nursery");
  await expect(nursery.getByLabel(/^Grade number/)).toHaveValue("0");
  await admin.getByRole("button", { name: "Save and check the lines" }).click();
  await admin.waitForURL(/step=rows/);
  const rows = await rowState(batch);
  for (const [ref, state, text] of [["Ledger G-1", "ready", ""], ["Ledger G-2", "ready", "5,500"], ["Ledger G-3", "decide", "same name and date of birth"], ["Ledger G-5", "ready", ""], ["Ledger G-6", "fix", "31/02/2015"], ["Ledger G-7", "fix", "is also on"], ["Ledger G-8", "fix", "Student name is missing"], ["Fees 5", "fix", "GRADE 9"], ["Old dues 2", "fix", "has to be corrected first"], ["Old dues 3", "fix", "G-99"]] as const)
    expect([ref, rows[ref].state, rows[ref].text]).toEqual([ref, state, expect.stringContaining(text)]);
  expect((await new AxeBuilder({ page: admin }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations.map((v) => v.id)).toEqual([]);
  // The error report has the school's own columns, so its lines can be corrected and sent again.
  const report = readSpreadsheet(new Uint8Array(await (await admin.request.get(`/move-from-excel/${batch}/report`)).body()));
  expect(report[0].rows[0]).toEqual([...HEAD, "Result", "What to do", "Row in your file"]);
  expect(report[0].rows.find((r) => r[0] === "G-6")!.slice(-3)).toEqual(["Needs correction", expect.stringContaining("not a real date"), "7"]);
  // The accountant can't approve while lines are open.
  await accountant.goto(`/move-from-excel/${batch}?step=cutover`);
  await expect(accountant.getByRole("button", { name: "Approve the cutover" })).toBeDisabled();
  expect(await totals()).toEqual({ students: 1, guardians: 0, opening: 0, invoices: 0 });
  expect(errors).toEqual([]);
});

test("problems are corrected in the file, and a look-alike needs a person's decision", async () => {
  await admin.goto(`/move-from-excel/${batch}?step=columns`);
  await upload(admin, file([...good, line("G-6", "Bad Date", "5A", "Father Six", "03005550006", 400, { dob: "28/02/2015" }), bad[1], bad[3]], [["Grade 5", "Tuition fee", 5000, "Monthly"], ["Grade 6", "Tuition fee", 5500, "Monthly"], ["Nursery", "Tuition fee", 4000, ""]], [["G-3", 1250]]), "students-2.xlsx", "Replace the file");
  await admin.goto(`/move-from-excel/${batch}?step=rows&state=fix`);
  await expect(admin.getByRole("table").getByRole("row")).toHaveCount(3); // heading, the empty name, and the balance that waits for G-3
  await admin.goto(`/move-from-excel/${batch}?step=rows&state=decide`);
  await admin.getByRole("row", { name: /Hina Khan/ }).getByRole("button", { name: "Add as new" }).click();
  await admin.waitForLoadState("networkidle");
  await admin.goto(`/move-from-excel/${batch}?step=rows&state=fix`);
  await admin.getByRole("button", { name: /Leave out all 1/ }).click();
  await admin.waitForLoadState("networkidle");
  expect(Object.values(await rowState(batch)).filter((r) => r.state === "fix" || r.state === "decide")).toEqual([]);
});

test("only an accountant approves, and only when the school's own total agrees", async () => {
  await admin.goto(`/move-from-excel/${batch}?step=cutover`);
  await expect(admin.getByText(/An accountant has to compare/)).toBeVisible();
  await expect(admin.getByRole("button", { name: "Approve the cutover" })).toHaveCount(0);
  await approve(accountant, batch, "15,400");
  await expect(accountant.getByText(/does not agree with the file/)).toBeVisible();
  await approve(accountant, batch, "15,400.50");
  await expect(accountant.getByRole("heading", { name: "Ready to import" })).toBeVisible();
  const [b] = await db`select status, cutover_on::text, source_total, approved_total, approved_students, approved_by from import_batches where id = ${batch}`;
  expect(b).toMatchObject({ status: "approved", cutover_on: cutover, source_total: 15400.5, approved_total: 15400.5, approved_students: 7 });
  // Approved means fixed: the file can't be replaced any more.
  await admin.goto(`/move-from-excel/${batch}?step=columns`);
  await expect(admin.locator('input[type="file"]')).toHaveCount(0);
});

test("an import that is cut off keeps what is done, and goes on without doing anything twice", async () => {
  test.setTimeout(90_000);
  // Hold one line in the database, so the import stops in the middle of the file.
  const lock = postgres(process.env.DATABASE_URL!, { max: 1 }), held = await lock.reserve();
  await held`begin`;
  await held`select 1 from import_rows where batch_id = ${batch} and source_ref = 'Ledger G-4' for update`;
  let calls = 0;
  await accountant.route(`**/move-from-excel/${batch}`, (r) => (r.request().method() === "POST" && ++calls > 1 ? r.abort() : r.continue()));
  await accountant.goto(`/move-from-excel/${batch}`);
  await accountant.getByRole("button", { name: "Start the import" }).click();
  const waiting = () => db<{ pid: number }[]>`select pid from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query ilike '%import_rows%'`;
  await expect.poll(async () => (await waiting()).length).toBe(1);
  // First the database connection breaks in the middle of a line. That line is undone and marked, not half saved.
  await db`select pg_terminate_backend(${(await waiting())[0].pid})`;
  await held`commit`;
  await expect.poll(async () => (await rowState(batch))["Ledger G-4"].state).toBe("failed");
  await expect.poll(async () => Object.values(await rowState(batch)).filter((r) => r.state === "ready").length).toBe(0);
  expect(await totals()).toMatchObject({ students: 7, opening: 14400.5 });
  expect((await db`select status from import_batches where id = ${batch}`)[0].status).toBe("importing");
  await accountant.unroute(`**/move-from-excel/${batch}`);
  await accountant.goto(`/move-from-excel/${batch}?step=rows&state=failed`);
  await accountant.getByRole("row", { name: /Omar Khan/ }).getByRole("button", { name: "Try again" }).click();
  await expect(accountant.getByRole("heading", { name: "Import finished" })).toBeVisible();
  await expect(accountant.getByText("The imported balances agree with the approved total.")).toBeVisible();
  held.release();
  await lock.end();
  expect(await totals()).toEqual({ students: 8, guardians: 5, opening: 15400.5, invoices: 6 });
});

test("the students, brothers and sisters, classes, fees and balances are what the file says", async () => {
  const list = await db<{ admission_no: string; label: string; guardian_id: number; joined_on: string }[]>`select st.admission_no, c.name || ' ' || se.name as label, st.guardian_id, st.joined_on::text from students st join sections se on se.id = st.section_id join classes c on c.id = se.class_id where st.school_id = ${s.id} and st.admission_no like 'G-%' order by st.admission_no`;
  expect(list.map((x) => `${x.admission_no} ${x.label}`)).toEqual(["G-1 Grade 5 A", "G-2 Grade 6 A", "G-3 Grade 5 A", "G-4 Grade 5 A", "G-5 Nursery B", "G-6 Grade 5 A", "G-7 Grade 5 A"]);
  expect(list[0].guardian_id).toBe(list[1].guardian_id);
  expect(list[2].guardian_id).toBe(list[3].guardian_id);
  expect((await db`select count(*)::int as n from fee_structures where school_id = ${s.id}`)[0].n).toBe(3);
  expect((await db`select count(*)::int as n from student_enrollments e join students x on x.id = e.student_id where x.school_id = ${s.id} and x.admission_no like 'G-%'`)[0].n).toBe(7);
  const [ob] = await db`select i.invoice_no, i.kind, i.period, i.due_on::text, i.status, o.source_ref, o.amount from opening_balances o join invoices i on i.id = o.invoice_id join students x on x.id = o.student_id where x.school_id = ${s.id} and x.admission_no = 'G-2'`;
  expect(ob).toMatchObject({ kind: "opening", period: "Opening balance", due_on: cutover, status: "unpaid", source_ref: "Ledger G-2", amount: 2250.5 });
  await accountant.goto(`/invoices/${ob.invoice_no}`);
  await expect(accountant.getByText(/It was not billed in SchoolPay/)).toBeVisible();
  await expect(accountant.getByText(/Ledger G-2\. Approved by Money Person/)).toBeVisible();
  expect((await db<{ action: string }[]>`select action from audit_log where school_id = ${s.id} and entity = 'import_batch' order by id`).map((a) => a.action)).toEqual(expect.arrayContaining(["import.uploaded", "import.file_replaced", "import.cutover_approved", "import.finished"]));
});

test("the same file again adds nothing, and a changed balance is refused", async () => {
  const before = await totals();
  await admin.goto("/move-from-excel");
  const again = await upload(admin, file([...good.slice(0, 2), good[2], line("G-4", "Omar Khan", "5A", "Imran Khan", "03015550003", 9999, { sex: "M" })], [["Grade 5", "Tuition fee", 5000, "Monthly"]], [["G-3", 1250]]));
  await admin.goto(`/move-from-excel/${again}?step=rows&state=all`);
  const rows = await rowState(again);
  expect(["Ledger G-1", "Ledger G-2", "Old dues 2", "Fees 2"].map((r) => rows[r].state)).toEqual(["skipped", "skipped", "skipped", "skipped"]);
  expect(rows["Ledger G-4"]).toMatchObject({ state: "fix", text: expect.stringContaining("can’t be imported twice") });
  await admin.getByRole("button", { name: /Leave out all/ }).click();
  await admin.waitForLoadState("networkidle");
  await approve(accountant, again, "21,000", "Already imported before");
  await expect(accountant.getByText("No line is ready to import.")).toBeVisible();
  await admin.goto(`/move-from-excel/${again}`);
  await admin.getByRole("button", { name: "Cancel this import" }).click();
  await admin.getByRole("button", { name: "Cancel the import" }).click();
  await admin.waitForURL("**/move-from-excel");
  expect(await totals()).toEqual(before);
});

test("two windows importing at once import each line once, and stop is safe between pieces", async ({ browser }) => {
  test.setTimeout(120_000);
  await admin.goto("/move-from-excel");
  await db`update sections set capacity = 200 where id = ${s.section["6A"]}`;
  const id = await upload(admin, file(Array.from({ length: 80 }, (_, i) => line(`M-${i}`, `Many Student ${i}`, "6A", `Father ${i}`, `0311555${String(1000 + i)}`, 10))));
  await approve(accountant, id, "800");
  await expect(accountant.getByRole("heading", { name: "Ready to import" })).toBeVisible();
  const second = await newPage(browser, s.admin.email);
  await second.goto(`/move-from-excel/${id}`);
  await Promise.all([accountant, second].map((p) => p.getByRole("button", { name: "Start the import" }).click()));
  await Promise.all([accountant, second].map((p) => expect(p.getByRole("heading", { name: "Import finished" })).toBeVisible({ timeout: 60_000 })));
  expect((await db`select count(*)::int as n, count(distinct admission_no)::int as d from students where school_id = ${s.id} and admission_no like 'M-%'`)[0]).toEqual({ n: 80, d: 80 });
  expect((await db`select sum(amount) as t, count(*)::int as n from opening_balances where batch_id = ${id}`)[0]).toEqual({ t: 800, n: 80 });
  await second.close();
});

test("the month's bills are separate from the brought-forward balances, for every school on its own", async () => {
  const other = await testSchool("excel-other", [[5, ["A"], 30]]), otherAdmin = await other.user("Other Money", "accountant");
  const them = await other.addStudent("Neighbour", "5A", 1);
  await db`insert into fee_structures (school_id, class_id, name, amount, frequency) values (${other.id}, ${other.cls[5]}, 'Tuition fee', 1000, 'monthly')`;
  const page = await newPage(accountant.context().browser()!, otherAdmin.email);
  for (const p of [accountant, page]) {
    await p.goto("/accountant/invoices");
    await p.getByRole("button", { name: /Generate/ }).first().click();
    await p.waitForLoadState("networkidle");
  }
  await expect.poll(async () => (await db`select count(*)::int as n from invoices where student_id = ${them} and kind = 'fees'`)[0].n).toBe(1);
  await expect.poll(async () => (await db`select count(*)::int as n from invoices i join students x on x.id = i.student_id where x.school_id = ${s.id} and x.admission_no = 'G-1'`)[0].n).toBe(2);
  // Another school can't see the import.
  await page.goto(`/move-from-excel/${batch}`);
  await expect(page.getByRole("heading", { name: "We couldn’t find that page" })).toBeVisible();
  expect((await page.request.get(`/move-from-excel/${batch}/report`)).status()).toBe(404);
  await page.close();
});
