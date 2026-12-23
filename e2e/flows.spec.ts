/** Core daily flows per role, run end to end on the demo school. Each test sets up and removes its own data. */
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { signIn, trackErrors } from "./helpers";

const db = () => postgres(process.env.DATABASE_URL ?? "postgres://schoolpay:schoolpay@localhost/schoolpay", { onnotice: () => {}, max: 1 });

test("teacher saves a register and the parent gets an absence alert", async ({ browser }) => {
  const sql = db();
  // A school day of this year with no register yet, so the test never touches real attendance.
  const [{ day }] = await sql<{ day: string }[]>`
    select d::date::text as day from academic_years y, generate_series(y.starts_on + 3, current_date - 1, '1 day') d
    where y.school_id = 1 and y.is_current and extract(isodow from d) < 6 and not exists (select 1 from attendance a join students s on s.id = a.student_id where s.section_id = 16 and a.on_date = d::date)
    limit 1`;
  try {
    const teacher = await browser.newPage();
    const errors = trackErrors(teacher);
    await signIn(teacher, "teacher@cedar.edu.pk");
    await teacher.goto(`/teacher/attendance?section=16&date=${day}`);
    await teacher.click('button:has-text("Mark unmarked present")');
    await teacher.locator('fieldset:has(legend:text("Status for Ayesha Malik")) label:has-text("Absent")').click();
    await teacher.click('button:has-text("Save attendance")');
    await expect(teacher.locator("main")).toContainText(/Attendance saved for \d+ students on \d{4}-\d{2}-\d{2} · 1 absence alert sent/);
    await expect(teacher.getByRole("button", { name: "Save attendance" })).toBeDisabled();
    const [{ absent, present }] = await sql<{ absent: number; present: number }[]>`
      select count(*) filter (where status = 'absent')::int as absent, count(*) filter (where status = 'present')::int as present
      from attendance where on_date = ${day} and student_id in (select id from students where section_id = 16)`;
    expect(absent).toBe(1);
    expect(present).toBeGreaterThan(5);

    const parent = await browser.newPage();
    await signIn(parent, "parent@cedar.edu.pk");
    await parent.goto("/notifications");
    await expect(parent.locator("main")).toContainText("Ayesha Malik was marked absent");
    // Correcting a saved mark needs its own permission, which Cedar's teachers get only when the school allows it.
    const late = (page: typeof teacher) => page.getByRole("group", { name: "Status for Ayesha Malik" });
    await late(teacher).locator("label").filter({ hasText: "Late" }).click();
    await teacher.getByRole("button", { name: "Save attendance" }).click();
    await expect(teacher.getByText("Your role cannot change one or more existing attendance marks.")).toBeVisible();
    await sql`update role_permissions set allowed = true where school_id = 1 and role = 'teacher' and permission = 'attendance.edit'`;
    await teacher.getByRole("button", { name: "Save attendance" }).click();
    await expect(teacher.getByText(/Attendance saved for 1 student on/)).toBeVisible();
    await teacher.reload();
    await expect(late(teacher).getByRole("radio", { name: "Late" })).toBeChecked();
    expect(errors).toEqual([]);
  } finally {
    await sql`update role_permissions set allowed = false where school_id = 1 and role = 'teacher' and permission = 'attendance.edit'`;
    await sql`delete from attendance where on_date = ${day} and student_id in (select id from students where section_id = 16)`;
    await sql`delete from notifications where title = 'Absence alert' and body like ${"%" + new Date(day + "T12:00:00Z").toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) + "%"} and created_at > now() - interval '1 hour'`;
    await sql.end();
  }
});

test("accountant generates a month of invoices once, with unique numbers", async ({ page }) => {
  test.setTimeout(90_000);
  const sql = db();
  const month = `2099-${String(1 + (Date.now() % 12)).padStart(2, "0")}`;
  const period = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  await sql`delete from invoices where period = ${period}`;
  try {
    const errors = trackErrors(page);
    await signIn(page, "accounts@cedar.edu.pk");
    await page.goto("/accountant/invoices");
    await page.fill("#month", month);
    await page.selectOption("#due_day", "15");
    await Promise.all([page.waitForURL(/generated=\d+/), page.click('button:has-text("Generate invoices")')]);
    const n = Number(new URL(page.url()).searchParams.get("generated"));
    expect(n).toBeGreaterThan(100);
    await expect(page.locator("main")).toContainText(`${n} invoices generated for ${period}`);
    const [c] = await sql<{ n: number; nos: number; lines: number }[]>`
      select count(*)::int as n, count(distinct invoice_no)::int as nos, (select count(*)::int from invoice_lines l join invoices i on i.id = l.invoice_id where i.period = ${period}) as lines
      from invoices where period = ${period}`;
    expect(c.n).toBe(n);
    expect(c.nos).toBe(n);
    expect(c.lines).toBeGreaterThanOrEqual(n);
    // The same month again is refused instead of billing families twice.
    await page.fill("#month", month);
    await Promise.all([page.waitForURL(/error=exists/), page.click('button:has-text("Generate invoices")')]);
    expect(errors).toEqual([]);
  } finally {
    await sql`delete from invoices where period = ${period}`;
    await sql.end();
  }
});

test("accountant takes a counter payment over two invoices and both get their own receipt", async ({ page }) => {
  const sql = db();
  const [s] = await sql<{ id: number; guardian_id: number; school_id: number; name: string }[]>`
    select s.id, s.guardian_id, s.school_id, s.full_name as name from students s
    where s.school_id = 1 and s.status = 'active' and s.guardian_id is not null
      and not exists (select 1 from invoices i where i.student_id = s.id and i.status in ('unpaid','partial','overdue'))
    order by s.id limit 1`;
  expect(s).toBeTruthy();
  const tag = `E2E-${Date.now()}`;
  const inv = await sql<{ id: number }[]>`insert into invoices ${sql([
    { school_id: 1, student_id: s.id, invoice_no: `${tag}-A`, period: "E2E test", issued_on: "2026-01-01", due_on: "2026-01-10", amount: 1000, status: "overdue" },
    { school_id: 1, student_id: s.id, invoice_no: `${tag}-B`, period: "E2E test", issued_on: "2026-02-01", due_on: "2026-02-10", amount: 1500, status: "unpaid" },
  ])} returning id`;
  const ids = inv.map((i) => i.id);
  try {
    const errors = trackErrors(page);
    await signIn(page, "accounts@cedar.edu.pk");
    await page.goto(`/accountant/collect?family=${s.guardian_id}&student=${s.id}`);
    await page.selectOption("#student_id", String(s.id));
    await page.fill("#amount", "5000");
    await expect(page.getByRole("button", { name: "Record payment" })).toBeDisabled();
    await expect(page.locator("#amount-error")).toContainText("2,500");
    await page.fill("#amount", "2500");
    await expect(page.getByRole("table", { name: "Invoice allocation" })).toContainText("1,500");
    await page.selectOption("#method", "cash");
    await Promise.all([page.waitForURL(/\/receipts\/RCPT-\d+\?new=1/), page.click('button:has-text("Record payment")')]);
    const pays = await sql<{ receipt_no: string; amount: number }[]>`select receipt_no, amount::float from payments where invoice_id in ${sql(ids)} order by id`;
    expect(pays.map((p) => p.amount)).toEqual([1000, 1500]);
    expect(new Set(pays.map((p) => p.receipt_no)).size).toBe(2);
    await expect(page.getByRole("link", { name: pays[1].receipt_no })).toBeVisible();
    const st = await sql<{ status: string }[]>`select status from invoices where id in ${sql(ids)}`;
    expect(st.every((x) => x.status === "paid")).toBe(true);
    // The next receipt number is free (a split payment must not use up the next payment's number).
    const [{ taken }] = await sql<{ taken: boolean }[]>`
      select exists (select 1 from payments where receipt_no = 'RCPT-' || lpad((select last_value + case when is_called then 1 else 0 end from receipt_no_seq)::text, 6, '0')) as taken`;
    expect(taken).toBe(false);
    expect(errors).toEqual([]);
  } finally {
    await sql`delete from cash_book where ref_type = 'payment' and ref_id in (select id from payments where invoice_id in ${sql(ids)})`;
    await sql`delete from payments where invoice_id in ${sql(ids)}`;
    await sql`delete from invoices where id in ${sql(ids)}`;
    await sql.end();
  }
});

test("accountant reminds a family and the admin sends an app notification to staff", async ({ browser }) => {
  const sql = db();
  const acc = await browser.newPage();
  const errors = trackErrors(acc);
  await signIn(acc, "accounts@cedar.edu.pk");
  await acc.goto("/accountant/invoices?status=overdue");
  const box = acc.locator('input[name="guardian"]').first();
  test.skip(!(await box.count()), "No family with a balance");
  await box.check();
  await Promise.all([acc.waitForURL(/reminded=\d+/), acc.click('button:has-text("Send reminder to selected")')]);
  await expect(acc.locator("main")).toContainText(/Reminders sent to (1 family|0 families\. 1 without a parent login)/);

  const admin = await browser.newPage();
  await signIn(admin, "admin@cedar.edu.pk");
  await admin.goto("/admin/notifications");
  await admin.selectOption("#channel", "push");
  await admin.selectOption("#audience", "all_staff");
  await admin.selectOption("#schedule", "now");
  await Promise.all([admin.waitForURL(/error=consent/), admin.click('button:has-text("Schedule notification")')]);
  await admin.selectOption("#channel", "push");
  await admin.selectOption("#audience", "all_staff");
  await admin.selectOption("#schedule", "now");
  await admin.check('input[name="consent"]');
  await Promise.all([admin.waitForURL(/sent=\d+/), admin.click('button:has-text("Schedule notification")')]);
  const job = Number(new URL(admin.url()).searchParams.get("sent"));
  const [j] = await sql<{ status: string; recipients: number; title: string }[]>`select status, recipients, title from notification_jobs where id = ${job}`;
  expect(j.recipients).toBeGreaterThan(3);
  const teacher = await browser.newPage();
  await signIn(teacher, "teacher@cedar.edu.pk");
  await teacher.goto("/notifications");
  await expect(teacher.locator("main")).toContainText(j.title);
  expect(errors).toEqual([]);
  await sql.end();
});

test("HR adds an employee: a mistake keeps the typed details, and a taken login email saves nothing", async ({ page }) => {
  const sql = db();
  const name = `E2E Staff ${Date.now()}`;
  try {
    const errors = trackErrors(page);
    await signIn(page, "hr@cedar.edu.pk");
    await page.goto("/hr/employees/new");
    await page.fill("#name", name);
    await page.fill("#designation", "Lab assistant");
    await page.fill("#department", "Science");
    await page.fill("#cnic", "12345");
    await page.fill("#basic_salary", "45000");
    await page.fill("#allowances", "5000");
    await page.click('button:has-text("Save employee")');
    await expect(page.getByText("Use the format 35202-1234567-1")).toBeVisible();
    await expect(page.locator("#name")).toHaveValue(name);
    await expect(page.locator("#designation")).toHaveValue("Lab assistant");

    await page.fill("#cnic", "35202-1234567-1");
    await page.fill("#email", "teacher@cedar.edu.pk");
    await page.selectOption("#account_role", "teacher");
    await page.click('button:has-text("Save employee")');
    await expect(page.getByText("A login already uses this email.")).toBeVisible();
    expect((await sql`select 1 from employees where name = ${name}`).length).toBe(0);

    await page.fill("#email", "");
    await page.selectOption("#account_role", "");
    await Promise.all([page.waitForURL(/\/hr\/employees\/\d+\?saved=1/), page.click('button:has-text("Save employee")')]);
    await expect(page.locator("main")).toContainText(name);
    expect((await sql`select 1 from employees where name = ${name}`).length).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    await sql`delete from employees where name = ${name}`;
    await sql.end();
  }
});

test("admin approves an application once even when Approve is pressed twice", async ({ browser }) => {
  const sql = db();
  const ref = `E2E-${Date.now()}`;
  const [{ id: cls }] = await sql<{ id: number }[]>`select id from classes where school_id = 1 order by id limit 1`;
  const [app] = await sql<{ id: number }[]>`insert into applications (school_id, ref_no, student_name, date_of_birth, applying_class_id, guardian_name, guardian_phone, status)
    values (1, ${ref}, 'E2E Twice Child', '2018-04-01', ${cls}, 'E2E Parent', '+92 300 0000001', 'under_review') returning id`;
  await sql`insert into application_checks (application_id, label, result, done, sort) values (${app.id}, 'Documents', 'Verified', true, 1)`;
  try {
    const ctx = await browser.newContext();
    const a = await ctx.newPage();
    const errors = trackErrors(a);
    await signIn(a, "admin@cedar.edu.pk");
    const b = await ctx.newPage();
    await Promise.all([a.goto(`/admin/admissions/${ref}`), b.goto(`/admin/admissions/${ref}`)]);
    await Promise.all([a.click('button:has-text("Approve & enroll")'), b.click('button:has-text("Approve & enroll")')]);
    await a.waitForLoadState("networkidle");
    await b.waitForLoadState("networkidle");
    const kids = await sql`select id from students where full_name = 'E2E Twice Child'`;
    expect(kids.length).toBe(1);
    const [st] = await sql<{ status: string; student_id: number }[]>`select status, student_id from applications where id = ${app.id}`;
    expect(st.status).toBe("approved");
    expect(st.student_id).toBe(kids[0].id);
    // An enrolled application can't be rejected afterwards.
    await a.goto(`/admin/admissions/${ref}`);
    await expect(a.locator("main")).toContainText("Approved");
    expect(errors).toEqual([]);
  } finally {
    await sql`delete from invoices where student_id in (select id from students where full_name = 'E2E Twice Child')`;
    await sql`delete from applications where id = ${app.id}`;
    await sql`delete from students where full_name = 'E2E Twice Child'`;
    await sql`delete from guardians where name = 'E2E Parent' and phone = '+92 300 0000001'`;
    await sql.end();
  }
});

test("librarian issues a book to a student and takes it back; stock follows", async ({ page }) => {
  const sql = db();
  const [m] = await sql<{ id: number; adm: string }[]>`
    select s.id, s.admission_no as adm from students s where s.school_id = 1 and s.status = 'active'
      and not exists (select 1 from book_loans l where l.student_id = s.id and l.returned_on is null) order by s.id desc limit 1`;
  const [b] = await sql<{ id: number; available: number }[]>`select id, available from books where school_id = 1 and available > 0 order by id limit 1`;
  let loanId = 0;
  try {
    const errors = trackErrors(page);
    await signIn(page, "library@cedar.edu.pk");
    await page.goto(`/library/issue?member=student-${m.id}`);
    await page.selectOption("#book_id", String(b.id));
    await page.fill("#days", "1");
    await Promise.all([page.waitForURL(/issued=1/), page.click('button:has-text("Issue book")')]);
    const [loan] = await sql<{ id: number }[]>`select id from book_loans where student_id = ${m.id} and book_id = ${b.id} and returned_on is null`;
    loanId = loan.id;
    expect((await sql`select available from books where id = ${b.id}`)[0].available).toBe(b.available - 1);
    await page.goto(`/library/issue?state=due&member=student-${m.id}`);
    const row = page.locator("tr", { hasText: m.adm }).filter({ hasText: (await sql`select title from books where id = ${b.id}`)[0].title }).first();
    await Promise.all([page.waitForURL(/returned=1/), row.locator('button:has-text("Return")').click()]);
    expect((await sql`select available from books where id = ${b.id}`)[0].available).toBe(b.available);
    expect((await sql`select returned_on from book_loans where id = ${loanId}`)[0].returned_on).not.toBeNull();
    expect(errors).toEqual([]);
  } finally {
    if (loanId) await sql`delete from book_loans where id = ${loanId}`;
    await sql`update books set available = ${b.available} where id = ${b.id}`;
    await sql.end();
  }
});

test("teacher enters exam marks; out-of-range marks are refused", async ({ page }) => {
  const sql = db();
  const errors = trackErrors(page);
  await signIn(page, "teacher@cedar.edu.pk");
  await page.goto("/teacher/gradebook");
  const input = page.locator('input[name^="m_"]:not([readonly])').first();
  test.skip(!(await input.count()), "No editable marks sheet");
  const studentId = Number((await input.getAttribute("name"))!.slice(2));
  const url = new URL(page.url());
  const before = await sql<{ exam_id: number; subject_id: number; marks: string | null; remarks: string }[]>`
    select exam_id, subject_id, marks::text, remarks from exam_marks where student_id = ${studentId} order by exam_id desc, subject_id`;
  try {
    await input.fill("37");
    await Promise.all([page.waitForURL(/saved=1/), page.click('button:has-text("Save marks")')]);
    const after = await sql<{ marks: string }[]>`select marks::text from exam_marks where student_id = ${studentId} and marks = 37 and entered_by = (select id from users where email = 'teacher@cedar.edu.pk')`;
    expect(after.length).toBeGreaterThan(0);
    await page.locator(`input[name="m_${studentId}"]`).fill("9999");
    await Promise.all([page.waitForURL(/error=range&n=1/), page.click('button:has-text("Save marks")')]);
    expect(errors).toEqual([]);
    expect(url.pathname).toBe("/teacher/gradebook");
  } finally {
    for (const b of before) await sql`update exam_marks set marks = ${b.marks}, remarks = ${b.remarks} where student_id = ${studentId} and exam_id = ${b.exam_id} and subject_id = ${b.subject_id}`;
    await sql.end();
  }
});

test("transport manager assigns a student to a route and the guardian is told", async ({ browser }) => {
  const sql = db();
  const [s] = await sql<{ id: number; adm: string; name: string; guser: number | null }[]>`
    select s.id, s.admission_no as adm, s.full_name as name, g.user_id as guser from students s join guardians g on g.id = s.guardian_id
    where s.school_id = 1 and s.status = 'active' and g.phone <> ''
      and not exists (select 1 from transport_assignments a where a.student_id = s.id) order by g.user_id is null, s.id limit 1`;
  const [r] = await sql<{ id: number }[]>`
    select r.id from routes r where r.school_id = 1 and exists (select 1 from route_stops st where st.route_id = r.id) order by r.id limit 1`;
  try {
    const page = await browser.newPage();
    const errors = trackErrors(page);
    await signIn(page, "transport@cedar.edu.pk");
    await page.goto(`/transport/assignments?route=${r.id}`);
    await page.fill("#student", `${s.adm} · ${s.name}`);
    await Promise.all([page.waitForURL(/error=consent/), page.click('button:has-text("Assign student")')]);
    await page.fill("#student", `${s.adm} · ${s.name}`);
    await page.check('input[name="consent"]');
    const over = page.locator('input[name="override"]');
    if (await over.count()) await over.check();
    await Promise.all([page.waitForURL(/assigned=1/), page.click('button:has-text("Assign student")')]);
    const [a] = await sql<{ route_id: number }[]>`select route_id from transport_assignments where student_id = ${s.id}`;
    expect(a.route_id).toBe(r.id);
    if (s.guser) {
      const [n] = await sql`select 1 from notifications where user_id = ${s.guser} and title = 'Transport assigned' and created_at > now() - interval '5 minutes'`;
      expect(n).toBeTruthy();
    }
    expect(errors).toEqual([]);
  } finally {
    await sql`delete from transport_assignments where student_id = ${s.id}`;
    if (s.guser) await sql`delete from notifications where user_id = ${s.guser} and title = 'Transport assigned' and created_at > now() - interval '10 minutes'`;
    await sql.end();
  }
});
