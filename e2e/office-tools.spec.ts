/** Office work that has to do what it says: messages, announcements, admission checks, library rules and one-time links. */
import { expect, test, type Page } from "@playwright/test";
import { signIn, trackErrors } from "./helpers";
import { addDays, db, testSchool, today, type TestSchool } from "./test-school";

test.describe.configure({ mode: "serial" });
let s: TestSchool, page: Page, parent: { id: number; email: string }, errors: string[], guardian: number, child: number;

test.beforeAll(async ({ browser }) => {
  s = await testSchool("office", [[4, ["A", "B"], 1]]);
  parent = await s.user("Family One", "parent");
  [{ id: guardian }] = await db<{ id: number }[]>`insert into guardians (school_id, name, relationship, phone, user_id) values (${s.id}, 'Family One', 'Father', '+92 300 5550001', ${parent.id}) returning id`;
  child = await s.addStudent("Amna", "4A", 1);
  await db`update students set guardian_id = ${guardian}, full_name = 'Amna Tariq', date_of_birth = '2016-05-01' where id = ${child}`;
  page = await (await browser.newContext()).newPage();
  errors = trackErrors(page);
  await signIn(page, s.admin.email);
});
test.afterAll(() => expect(errors).toEqual([]));

test("SMS can't be chosen, also from an old SMS template", async () => {
  await db`insert into notification_templates (school_id, key, name, channel, body) values (${s.id}, 'old_text', 'Old text', 'sms', 'Please pay {{balance}}')`;
  await page.goto("/admin/notifications");
  await expect(page.locator("select[name=channel] option")).toHaveText(["App notification", "WhatsApp", "Email"]);
  const [t] = await db<{ id: number }[]>`select id from notification_templates where school_id = ${s.id} and name = 'Old text'`;
  await page.goto(`/admin/notifications?template=${t.id}`);
  await expect(page.locator("select[name=channel]")).toHaveValue("push");
});

test("an announcement for later reaches its readers once, on its day", async () => {
  await db`insert into notices (school_id, title, body, audience, status, published_at, author_id) values
    (${s.id}, 'Sports day', 'Bring a water bottle and a cap.', 'parents', 'scheduled', now() - interval '1 hour', ${s.admin.id}),
    (${s.id}, 'Winter break', 'The school is closed for a week.', 'parents', 'scheduled', now() + interval '3 days', ${s.admin.id})`;
  await Promise.all([page.goto("/admin/announcements"), page.context().request.get("/admin/announcements")]);
  await page.goto("/admin/announcements");
  const told = await db<{ title: string }[]>`select title from notifications where user_id = ${parent.id} and title like 'Notice:%'`;
  expect(told.map((n) => n.title)).toEqual(["Notice: Sports day"]);
  expect((await db<{ status: string }[]>`select status from notices where school_id = ${s.id} order by title`).map((n) => n.status)).toEqual(["published", "scheduled"]);
});

test("a fee reminder counts the families that were told", async () => {
  const other = await s.addStudent("Nologin", "4B", 1);
  const [silent] = await db<{ id: number }[]>`insert into guardians (school_id, name, relationship, phone) values (${s.id}, 'Family Two', 'Mother', '+92 300 5550002') returning id`;
  await db`update students set guardian_id = ${silent.id} where id = ${other}`;
  for (const [i, st] of [child, other].entries()) {
    await db`insert into invoices (school_id, student_id, invoice_no, period, issued_on, due_on, amount, status) values (${s.id}, ${st}, ${`${s.run}-${i}`}, 'Office test', ${addDays(today, -40)}, ${addDays(today, -30)}, 1000, 'overdue')`;
  }
  await page.goto("/accountant/invoices");
  for (const id of [guardian, silent.id]) await page.check(`input[name=guardian][value="${id}"]`);
  await Promise.all([page.waitForURL(/reminded=1/), page.getByRole("button", { name: "Send reminder to selected" }).click()]);
  await expect(page.locator("main")).toContainText("Reminders sent to 1 family. 1 without a parent login got none");
  const [job] = await db<{ recipients: number; delivered: number }[]>`select recipients, delivered from notification_jobs where school_id = ${s.id}`;
  expect(job).toEqual({ recipients: 2, delivered: 1 });
});

test("the duplicate check searches, and a full section is said before approval", async () => {
  const [app] = await db<{ id: number }[]>`insert into applications (school_id, ref_no, student_name, date_of_birth, applying_class_id, applying_section, guardian_name, guardian_phone, status)
    values (${s.id}, ${`${s.run}-app`}, 'amna  tariq', '2017-01-09', ${s.cls[4]}, 'A', 'Family One', '0300 5550001', 'under_review') returning id`;
  await db`insert into application_checks (application_id, label, result, done, sort) values (${app.id}, 'Duplicate check', 'Pending', false, 1)`;
  await page.goto(`/admin/admissions/${s.run}-app`);
  await expect(page.locator("main")).toContainText("POSSIBLE DUPLICATE");
  await expect(page.locator("main")).toContainText("Every section of this class is full (A 1/1, B 1/1)");
  await page.getByRole("button", { name: /Duplicate check/ }).click();
  await expect(page.getByRole("button", { name: /Duplicate check · 1 similar: Amna Tariq \(T-Amna\)/ })).toBeVisible();
  // With a free seat in B the child goes there, although A was asked for.
  await db`update sections set capacity = 2 where id = ${s.section["4B"]}`;
  await page.reload();
  await expect(page.locator("main")).toContainText("Section A is full (1/1)");
  await Promise.all([page.waitForURL(/approved=1/), page.getByRole("button", { name: "Approve & enroll" }).click()]);
  const [st] = await db<{ section_id: number }[]>`select section_id from students s join applications a on a.student_id = s.id where a.id = ${app.id}`;
  expect(st.section_id).toBe(s.section["4B"]);
  await expect(page.getByRole("link", { name: "Create the parent login" })).toBeVisible();
});

test("the school sets its own library rules", async () => {
  const [book] = await db<{ id: number }[]>`insert into books (school_id, title, author, isbn, category, shelf, copies, available) values (${s.id}, 'Atlas', 'Someone', '', 'Reference', 'A1', 5, 5) returning id`;
  await page.goto("/library/issue");
  await page.locator("summary", { hasText: "Library rules" }).click();
  await page.fill("#fine_per_day", "5"); await page.fill("#loan_days", "7"); await page.fill("#student_limit", "1");
  await Promise.all([page.waitForURL(/rules=1/), page.getByRole("button", { name: "Save rules" }).click()]);
  const issue = async (url: RegExp) => {
    await page.goto(`/library/issue?member=student-${child}`);
    await expect(page.locator("#days")).toHaveValue("7");
    await page.selectOption("#book_id", String(book.id));
    await Promise.all([page.waitForURL(url), page.getByRole("button", { name: "Issue book" }).click()]);
  };
  await issue(/issued=1/);
  await issue(/error=limit/);
  await db`update book_loans set issued_on = current_date - 10, due_on = current_date - 3 where book_id = ${book.id}`;
  await page.goto("/library/issue?state=overdue");
  await Promise.all([page.waitForURL(/returned=1&fine=15/), page.getByRole("button", { name: /Return/ }).first().click()]);
  expect((await db<{ available: number }[]>`select available from books where id = ${book.id}`)[0].available).toBe(5);
});

test("an invitation link is shown to its maker and stays out of the address", async ({ browser }) => {
  await page.goto("/admin/users/invite");
  await page.fill("#name", "New Librarian"); await page.fill("#email", `${s.run}-lib@e2e.test`);
  await page.selectOption("#role", "librarian");
  await Promise.all([page.waitForURL(/invited=\d+/), page.locator("main form button[type=submit]").click()]);
  expect(page.url()).not.toContain("token");
  await expect(page.getByText(/^\/reset-password\?token=/)).toBeVisible();
  // Another admin who opens the same address sees no link.
  const other = await s.user("Second Admin", "school_admin"), p2 = await browser.newPage();
  await signIn(p2, other.email);
  await p2.goto(page.url());
  await expect(p2.getByText("Invitation created.")).toBeVisible();
  await expect(p2.getByText(/reset-password\?token=/)).toHaveCount(0);
  await p2.close();
});
