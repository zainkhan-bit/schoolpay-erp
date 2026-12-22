import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { addDays, presetDates } from "../src/lib/date-range";
import { signIn, trackErrors } from "./helpers";

/**
 * Report filters on fees, students, transfers and reports. A student with invoices and payments placed on the edges of
 * last month, last week and last year is created for the run, so every expected number is known.
 */
const db = postgres(process.env.DATABASE_URL!, { max: 1, types: { numeric: { to: 1700, from: [1700], serialize: String, parse: Number } } });
const SCHOOL = 1;
const TZ = "Asia/Karachi";
const today = new Date().toLocaleDateString("en-CA", { timeZone: TZ });
const month = presetDates("last_month", today) as { from: string; to: string };
const thisMonth = presetDates("this_month", today) as { from: string; to: string };
const week = presetDates("last_week", today) as { from: string; to: string };
const lastYear = presetDates("last_year", today) as { from: string; to: string };
const NAME = "Filterina Boundary";
let studentId: number;
let section: { id: number; class_id: number; label: string };

async function invoice(no: string, due: string, amount: number, issued = addDays(due, -9)) {
  const [r] = await db<{ id: number }[]>`insert into invoices (school_id, student_id, invoice_no, period, issued_on, due_on, amount) values (${SCHOOL}, ${studentId}, ${no}, 'Filter test', ${issued}, ${due}, ${amount}) returning id`;
  return r.id;
}
/** Pay at a local (Karachi) wall-clock time. */
async function pay(invoiceId: number, receipt: string, amount: number, at: string) {
  await db`insert into payments (school_id, invoice_id, student_id, receipt_no, amount, method, received_at) values (${SCHOOL}, ${invoiceId}, ${studentId}, ${receipt}, ${amount}, 'cash', ${at}::timestamp at time zone ${TZ})`;
  await db`update invoices set paid = paid + ${amount}, status = case when paid + ${amount} >= amount - discount + fine then 'paid' else 'partial' end where id = ${invoiceId}`;
}
const cleanup = async () => { await db`delete from students where school_id = ${SCHOOL} and full_name = ${NAME}`; };

test.beforeAll(async () => {
  await cleanup();
  [section] = await db<(typeof section)[]>`select se.id, se.class_id, c.name || se.name as label from sections se join classes c on c.id = se.class_id where c.school_id = ${SCHOOL} and c.grade_level = 5 order by se.name limit 1`;
  [{ id: studentId }] = await db<{ id: number }[]>`insert into students (school_id, full_name, gender, section_id, joined_on, campus_id) values (${SCHOOL}, ${NAME}, 'female', ${section.id}, ${lastYear.to}, 1) returning id`;
  const old = addDays(lastYear.from, -40);
  await invoice("FLT-M-BEFORE", addDays(month.from, -1), 100, old);
  const first = await invoice("FLT-M-FIRST", month.from, 1000, old);
  const last = await invoice("FLT-M-LAST", month.to, 2000, old);
  await invoice("FLT-M-AFTER", thisMonth.from, 4000, old);
  await invoice("FLT-Y-START", lastYear.from, 10, old);
  await invoice("FLT-Y-END", lastYear.to, 20, old);
  await pay(first, "FLT-R1", 400, `${month.to} 23:59:59`); // last second of last month: still last month
  await pay(first, "FLT-R2", 600, `${thisMonth.from} 00:00:00`); // first second of this month
  await pay(last, "FLT-R3", 500, `${month.from} 00:00:00`);
});
test.afterAll(async () => { await cleanup(); await db.end(); });

const row = (page: Page, text: string) => page.locator("main tbody tr", { hasText: text });
const count = (page: Page, text: string) => expect(page.getByRole("group", { name: "Active filters" }).getByRole("status")).toContainText(text);
const csvRows = (text: string) => text.replace(/^\uFEFF/, "").trim().split("\r\n").slice(1).map((l) => l.split(","));

test("fees: due date, payment date and past balance answer different questions", async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page, "accounts@cedar.edu.pk");
  const url = (q: string, find = "FLT-M") => `/accountant/fees?q=${find}&${q}`;

  // due last month: both boundary days and nothing outside them
  await page.goto(url("range=last_month"));
  await count(page, "2 invoices");
  await expect(row(page, "FLT-M-FIRST")).toContainText("Paid");
  await expect(row(page, "FLT-M-LAST")).toContainText("PKR 1,500");
  // unpaid / part paid / not fully paid
  await page.goto(url("range=last_month&status=partial"));
  await count(page, "1 invoice");
  await page.goto(url("range=last_month&status=unpaid"));
  await count(page, "0 invoices");
  await expect(page.getByText("No invoices match these filters.")).toBeVisible();
  await page.goto(url("range=last_month&status=paid"));
  await count(page, "1 invoice");
  await page.goto(url("range=last_year", "FLT-Y"));
  await count(page, "2 invoices");
  await expect(row(page, "FLT-Y-START")).toBeVisible();
  await expect(row(page, "FLT-Y-END")).toBeVisible();

  // money collected last month: by receipt time in the school's time zone, including the whole last day
  await page.goto(url("basis=paid&range=last_month", "FLT-R"));
  await count(page, "2 payments");
  await expect(row(page, "FLT-R1")).toBeVisible();
  await expect(row(page, "FLT-R3")).toBeVisible();
  await expect(page.locator("main")).toContainText("PKR 900");
  await page.goto(url("basis=paid&range=this_month", "FLT-R"));
  await count(page, "1 payment");
  await expect(row(page, "FLT-R2")).toBeVisible();

  // still owed at the end of last month: the later payment is not counted
  await page.goto(url("basis=balance&range=last_month&status=open"));
  await expect(row(page, "FLT-M-FIRST")).toContainText("PKR 600");
  await expect(row(page, "FLT-M-LAST")).toContainText("PKR 1,500");
  await expect(row(page, "FLT-M-AFTER")).toContainText("Unpaid"); // issued already, not due yet that day
  await page.goto(url("basis=balance&range=today&status=open"));
  await expect(row(page, "FLT-M-FIRST")).toHaveCount(0);
  await expect(row(page, "FLT-M-AFTER")).toContainText(today > thisMonth.from ? "Overdue" : "Unpaid");
  expect(errors).toEqual([]);
});

test("fees: a reversal, a refund or a late fee recorded later does not change a past balance", async ({ page }) => {
  await signIn(page, "accounts@cedar.edu.pk");
  const [inv] = await db<{ id: number }[]>`select id from invoices where invoice_no = 'FLT-M-LAST'`;
  const [r3] = await db<{ id: number }[]>`select id from payments where receipt_no = 'FLT-R3'`;
  const [event] = await db<{ id: number }[]>`insert into finance_events (school_id, entity, entity_id, event, before, created_at)
    select ${SCHOOL}, 'invoice', id, 'updated', to_jsonb(i) || '{"fine": 0, "status": "partial"}', ${`${thisMonth.from} 09:00`}::timestamp at time zone ${TZ} from invoices i where id = ${inv.id} returning id`;
  expect(event.id).toBeTruthy();
  await db.begin(async (tx) => {
    await tx`update payments set status = 'reversed', reversal_reason = 'test' where id = ${r3.id}`;
    await tx`update invoices set paid = 0, fine = 300, status = 'overdue' where id = ${inv.id}`;
    await tx`insert into cash_book (school_id, entry_date, description, direction, amount, ref_type, ref_id) values (${SCHOOL}, current_date, 'FLT reversal', 'out', 500, 'reversal', ${r3.id})`;
  });
  try {
    await page.goto("/accountant/fees?q=FLT-M-LAST&basis=balance&range=last_month");
    await expect(row(page, "FLT-M-LAST")).toContainText("PKR 1,500");
    await page.goto("/accountant/fees?q=FLT-M-LAST&basis=balance&range=all");
    await expect(row(page, "FLT-M-LAST")).toContainText("PKR 2,300");
    await page.goto("/accountant/fees?q=FLT-R3&basis=paid");
    await count(page, "0 payments"); // reversed receipts were never collected
  } finally {
    await db`delete from cash_book where description = 'FLT reversal'`;
  }
});

test("fees: combined filters, totals, pages and the CSV describe the same records", async ({ page }) => {
  await signIn(page, "accounts@cedar.edu.pk");
  const query = `status=open&class=${section.class_id}&range=last_month`;
  const [want] = await db<{ n: number; owed: number }[]>`select count(*)::int as n, sum(i.amount - i.discount + i.fine - i.paid) as owed from invoices i join students s on s.id = i.student_id join sections se on se.id = s.section_id
    where i.school_id = ${SCHOOL} and se.class_id = ${section.class_id} and i.status <> 'void' and i.due_on between ${month.from} and ${month.to} and i.amount - i.discount + i.fine > i.paid`;
  await page.goto(`/accountant/fees?${query}`);
  await count(page, `${want.n} invoice`);
  await expect(page.locator("main")).toContainText(`PKR ${want.owed.toLocaleString("en-PK")}`);
  const csv = await page.request.get(`/accountant/fees/export?${query}`);
  expect(csv.status()).toBe(200);
  const lines = csvRows(await csv.text());
  expect(lines).toHaveLength(want.n + 1);
  expect(Number(lines.at(-1)![9])).toBe(want.owed);
  expect(lines.slice(0, -1).reduce((s, l) => s + Number(l[9]), 0)).toBe(want.owed);

  // paging keeps the filters and the totals; a page past the end shows the last one
  await page.goto("/accountant/fees?range=last_month");
  const total = await page.getByRole("group", { name: "Active filters" }).getByRole("status").innerText();
  await page.getByRole("link", { name: "Next →" }).click();
  await expect(page).toHaveURL(/range=last_month.*page=2/);
  await expect(page.getByText(/Showing 26–50 of/)).toBeVisible();
  await count(page, total.replace(" for", ""));
  await page.goto("/accountant/fees?range=last_month&page=99999");
  await expect(page.locator("main tbody tr").first()).toContainText("INV-");
});

test("filter bar: pick, combine, remove and clear filters; custom ranges are checked", async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page, "accounts@cedar.edu.pk");
  await page.goto("/accountant/fees", { waitUntil: "networkidle" }); // the filters react once the page's script has loaded
  await page.getByLabel("Date range").selectOption("last_month");
  await expect(page).toHaveURL(/range=last_month/);
  await page.getByLabel("Class", { exact: true }).selectOption(String(section.class_id));
  await expect(page).toHaveURL(new RegExp(`class=${section.class_id}`));
  await page.getByLabel("Section", { exact: true }).selectOption(String(section.id));
  await expect(page.getByRole("link", { name: `Remove filter Section ${section.label}` })).toBeVisible();
  await page.getByRole("link", { name: /Remove filter Due date: Last month/ }).click();
  await expect(page).not.toHaveURL(/range=/);
  await expect(page.getByLabel("Date range")).toHaveValue("all");
  await page.getByRole("link", { name: "Clear all" }).click();
  await expect(page).toHaveURL(/\/accountant\/fees$/);
  await expect(page.getByLabel("Class", { exact: true })).toHaveValue("");

  // choosing "Custom range" opens the boxes without reloading; the end date is included
  await page.getByLabel("Date range").selectOption("custom");
  await page.getByLabel("From", { exact: true }).fill(month.to);
  await page.getByLabel("To", { exact: true }).fill(month.to);
  await page.getByLabel("Student").fill("FLT-M");
  await count(page, "1 invoice");
  await expect(row(page, "FLT-M-LAST")).toBeVisible();

  for (const [q, message] of [[`from=${month.to}&to=${month.from}`, "on or before"], ["from=2026-02-31&to=2026-03-01", "real calendar dates"], [`from=${month.from}&to=`, "both a From and a To"]]) {
    await page.goto(`/accountant/fees?range=custom&${q}`);
    await expect(page.locator("main").getByRole("alert")).toContainText(message);
    await expect(page.getByText("Fix the date range to see records.")).toBeVisible();
    expect((await page.request.get(`/accountant/fees/export?range=custom&${q}`)).status()).toBe(400);
  }
  // junk in the URL is ignored, not sent to the database
  await page.goto("/accountant/fees?class=abc&section=-1&year=999999&status=nope&basis=x&page=zz&q=%25%27");
  await expect(page.getByText("No invoices match these filters.")).toBeVisible();
  expect(errors).toEqual([]);
});

test("filters respect who may see the data", async ({ browser }) => {
  const as = async (email: string) => { const p = await (await browser.newContext()).newPage(); await signIn(p, email); return p; };
  const teacher = await as("teacher@cedar.edu.pk");
  for (const path of ["/accountant/fees", "/admin/transfers", "/admin/students"]) {
    await teacher.goto(path);
    await expect(teacher.locator("main")).not.toContainText(NAME);
    expect((await teacher.request.get(`${path}/export?q=Filterina`)).status()).toBe(403);
  }
  // another school's admin sees none of it, even with this school's class id
  const other = await as("admin@beacon.edu.pk");
  await other.goto(`/accountant/fees?q=Filterina&class=${section.class_id}`);
  await count(other, "0 invoices");
  expect(await (await other.request.get("/admin/students/export?q=Filterina&status=all")).text()).not.toContain(NAME);
  // exporting needs "View reports"
  const accountant = await as("accounts@cedar.edu.pk");
  const [old] = await db<{ allowed: boolean }[]>`select allowed from role_permissions where school_id = ${SCHOOL} and role = 'accountant' and permission = 'reports.view'`;
  await db`insert into role_permissions (school_id, role, permission, allowed) values (${SCHOOL}, 'accountant', 'reports.view', false) on conflict (school_id, role, permission) do update set allowed = false`;
  try {
    expect((await accountant.request.get("/accountant/fees/export")).status()).toBe(403);
    await accountant.goto("/accountant/fees");
    await expect(accountant.getByRole("link", { name: "Export CSV" })).toHaveCount(0);
  } finally {
    if (old) await db`update role_permissions set allowed = ${old.allowed} where school_id = ${SCHOOL} and role = 'accountant' and permission = 'reports.view'`;
    else await db`delete from role_permissions where school_id = ${SCHOOL} and role = 'accountant' and permission = 'reports.view'`;
  }
});

test("students: past academic year shows the class of that year; dates and status combine; export matches", async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page, "admin@cedar.edu.pk");
  const [past] = await db<{ student: string; admission_no: string; year: number; was: string; class_id: number; now: string }[]>`
    select s.full_name as student, s.admission_no, e.academic_year_id as year, c.name || se.name as was, c.id as class_id, c2.name || se2.name as now
    from student_enrollments e join students s on s.id = e.student_id join sections se on se.id = e.section_id join classes c on c.id = se.class_id
    join sections se2 on se2.id = s.section_id join classes c2 on c2.id = se2.class_id join academic_years y on y.id = e.academic_year_id
    where s.school_id = ${SCHOOL} and not y.is_current and s.section_id <> e.section_id order by s.id limit 1`;
  await page.goto(`/admin/students?q=${past.admission_no}`);
  await expect(row(page, past.admission_no)).toContainText(past.now);
  await page.goto(`/admin/students?q=${past.admission_no}&year=${past.year}`);
  await expect(row(page, past.admission_no)).toContainText(past.was);
  await expect(row(page, past.admission_no)).toContainText("Completed");
  await page.goto(`/admin/students?year=${past.year}&class=${past.class_id}`);
  const [n] = await db<{ n: number }[]>`select count(*)::int as n from student_enrollments e join sections se on se.id = e.section_id where e.academic_year_id = ${past.year} and se.class_id = ${past.class_id} and e.status <> 'cancelled'`;
  await count(page, `${n.n} students`);
  expect(csvRows(await (await page.request.get(`/admin/students/export?year=${past.year}&class=${past.class_id}`)).text())).toHaveLength(n.n);

  // admission date (last year) and enrollment date (this year's class) are separate questions
  await page.goto("/admin/students?q=Filterina&range=last_year");
  await count(page, "1 student");
  await page.goto("/admin/students?q=Filterina&range=last_month");
  await count(page, "0 students");
  const [enrolled] = await db<{ on: string }[]>`select started_on::text as on from student_enrollments where student_id = ${studentId}`;
  await page.goto(`/admin/students?q=Filterina&basis=enrollment&range=custom&from=${enrolled.on}&to=${enrolled.on}`);
  await count(page, "1 student");
  // status
  await db`update students set status = 'inactive' where id = ${studentId}`;
  await page.goto("/admin/students?q=Filterina");
  await count(page, "0 students");
  await page.goto(`/admin/students?q=Filterina&status=inactive&section=${section.id}`);
  await count(page, "1 student");
  await page.goto("/admin/students?q=Filterina&status=all");
  await count(page, "1 student");
  await db`update students set status = 'active' where id = ${studentId}`;
  expect(errors).toEqual([]);
});

test("coordinator sees only their campus, with the same filters", async ({ page }) => {
  await signIn(page, "coordinator@cedar.edu.pk");
  await page.goto("/coordinator/students");
  const [n] = await db<{ n: number }[]>`select count(*)::int as n from students where school_id = ${SCHOOL} and status = 'active' and campus_id = 1`;
  await count(page, `${n.n.toLocaleString("en-PK")} students`);
  const [other] = await db<{ admission_no: string }[]>`select admission_no from students where school_id = ${SCHOOL} and campus_id = 2 limit 1`;
  await page.goto(`/coordinator/students?q=${other.admission_no}&status=all`);
  await count(page, "0 students");
});

test("transfers: type, status, and recorded date against effective date", async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page, "admin@cedar.edu.pk");
  // recorded late on the last day of last month (Karachi), effective this month; and one still to come
  await db`insert into student_transfers (school_id, student_id, kind, from_campus_id, to_campus_id, effective_on, reason, created_at) values
    (${SCHOOL}, ${studentId}, 'transfer', 2, 1, ${thisMonth.from}, 'Filter test boundary', ${`${month.to} 23:30`}::timestamp at time zone ${TZ}),
    (${SCHOOL}, ${studentId}, 'withdrawal', 1, null, ${addDays(today, 40)}, 'Filter test pending', ${`${week.to} 23:30`}::timestamp at time zone ${TZ})`;
  const go = (q: string) => page.goto(`/admin/transfers?q=Filterina&${q}`);
  await go("range=last_month&type=campus");
  await count(page, "1 transfer");
  await go("range=last_month&type=campus&basis=effective");
  await count(page, "0 transfers");
  await go("range=this_month&type=campus&basis=effective");
  await count(page, "1 transfer");
  await go("status=pending");
  await expect(row(page, "Filter test pending")).toContainText("Outgoing");
  await count(page, "1 transfer");
  await go("range=last_week&type=outgoing");
  await count(page, "1 transfer");
  await go("status=completed&type=outgoing");
  await count(page, "0 transfers");
  const csv = await page.request.get("/admin/transfers/export?q=Filterina");
  expect(csvRows(await csv.text())).toHaveLength(2);
  expect(errors).toEqual([]);
});

test("reports keep date links working and use the same presets", async ({ page }) => {
  await signIn(page, "admin@cedar.edu.pk");
  await page.goto(`/reports/fees?from=${month.from}&to=${month.to}`);
  await expect(page.getByLabel("Date range")).toHaveValue("custom");
  const custom = await page.locator("main table").innerText();
  await page.goto("/reports/fees?range=last_month");
  expect(await page.locator("main table").innerText()).toBe(custom);
  await page.goto("/reports/fees?range=custom&from=2026-05-02&to=2026-05-01");
  await expect(page.locator("main").getByRole("alert")).toContainText("on or before");
  expect((await page.request.get("/reports/fees/export?range=custom&from=2026-05-02&to=2026-05-01")).status()).toBe(400);
  expect((await page.request.get("/reports/fees/export?range=last_month")).status()).toBe(200);
});
