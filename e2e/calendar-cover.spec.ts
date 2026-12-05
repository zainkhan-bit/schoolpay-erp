/** Academic calendar and substitute (cover) planning, end to end. */
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { signIn, trackErrors } from "./helpers";

const db = () => postgres(process.env.DATABASE_URL ?? "postgres://schoolpay:schoolpay@localhost/schoolpay", { onnotice: () => {}, max: 1 });

test("admin adds a calendar date, notifies teachers, and a teacher sees it", async ({ browser }) => {
  const title = `Science fair ${Date.now()}`;
  const admin = await browser.newPage();
  const errors = trackErrors(admin);
  await signIn(admin, "admin@cedar.edu.pk");
  await admin.goto("/calendar?new=1");
  await admin.fill("#title", title);
  await admin.selectOption("#kind", "event");
  const day = await admin.inputValue("#from_date");
  await admin.selectOption("#audience", "teachers");
  await admin.fill("#description", "Projects in the main hall.");
  await Promise.all([admin.waitForURL(/saved=1/), admin.click('button:has-text("Add to calendar")')]);
  await expect(admin.locator("main")).toContainText(title);
  await expect(admin.locator("main")).toContainText(/people notified/);

  const teacher = await browser.newPage();
  await signIn(teacher, "teacher@cedar.edu.pk");
  await teacher.goto(`/calendar?m=${day.slice(0, 7)}`);
  await expect(teacher.locator("main")).toContainText(title);
  await teacher.goto("/notifications");
  await expect(teacher.locator("main")).toContainText(title);

  const parent = await browser.newPage();
  await signIn(parent, "parent@cedar.edu.pk");
  await parent.goto(`/calendar?m=${day.slice(0, 7)}`);
  await expect(parent.locator("main")).not.toContainText(title);

  await admin.goto(`/calendar?m=${day.slice(0, 7)}`);
  await admin.click(`button[aria-label="Delete ${title}"]`);
  await Promise.all([admin.waitForURL(/deleted=1/), admin.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click()]);
  await expect(admin.locator("main")).not.toContainText(title);
  await Promise.all([admin.waitForURL(/standard=/), admin.click('button:has-text("Add standard dates")')]);
  expect(errors).toEqual([]);
});

test("approved leave asks the admin for cover; the substitute is told and sees the lesson", async ({ browser }) => {
  test.setTimeout(120_000);
  const sql = db();
  // A weekday a few days ahead and a teacher (not the demo teacher) who teaches in a period when the demo teacher is free.
  const [pick] = await sql<{ day: string; emp: number; name: string; school: number; period: number }[]>`
    select d::date::text as day, e.id as emp, e.name, e.school_id as school, ts.period
    from generate_series(current_date + 2, current_date + 9, '1 day') d
    join timetable_slots ts on ts.day_of_week = extract(isodow from d) join employees e on e.id = ts.teacher_id
    where e.id <> 1 and e.status = 'active'
      and not exists (select 1 from timetable_slots f where f.teacher_id = 1 and f.day_of_week = ts.day_of_week and f.period = ts.period)
      and not exists (select 1 from leave_requests l where l.employee_id = e.id and d::date between l.from_date and l.to_date and l.status <> 'rejected')
      and not exists (select 1 from staff_attendance sa where sa.employee_id = e.id and sa.on_date = d::date)
    order by d, e.id, ts.period limit 1`;
  expect(pick).toBeTruthy();
  const day = pick.day;
  const [{ id: leaveId }] = await sql<{ id: number }[]>`insert into leave_requests (school_id, employee_id, kind, from_date, to_date, reason)
    values (${pick.school}, ${pick.emp}, 'sick', ${day}, ${day}, 'E2E cover test') returning id`;
  try {
    const hr = await browser.newPage();
    const errors = trackErrors(hr);
    await signIn(hr, "hr@cedar.edu.pk");
    await hr.goto("/hr/leave?status=pending");
    const row = hr.locator("li", { hasText: "E2E cover test" });
    await Promise.all([hr.waitForURL(/decided=approved/), row.locator('button:has-text("Approve")').click()]);

    const admin = await browser.newPage();
    await signIn(admin, "admin@cedar.edu.pk");
    await admin.goto("/notifications");
    await expect(admin.locator("main")).toContainText(`${pick.name} is on sick leave`);
    await admin.goto(`/cover?date=${day}`);
    await expect(admin.locator("main")).toContainText(pick.name);
    const select = admin.locator(`select[aria-label^="Substitute for period ${pick.period},"]`).first();
    const farah = await select.locator("option", { hasText: "Farah Javed" }).getAttribute("value");
    expect(farah).toBeTruthy();
    await select.selectOption(farah!);
    const form = admin.locator("form", { has: select });
    await form.locator('input[name="note"]').fill("Worksheets on the desk");
    await Promise.all([admin.waitForURL(/assigned=1/), form.locator('button:has-text("Assign")').click()]);
    await expect(admin.locator("main")).toContainText("Farah Javed");

    const teacher = await browser.newPage();
    await signIn(teacher, "teacher@cedar.edu.pk");
    await expect(teacher.locator("main")).toContainText("Upcoming cover lessons");
    await expect(teacher.locator("main")).toContainText(`For ${pick.name} · Worksheets on the desk`);
    await teacher.goto("/notifications");
    await expect(teacher.locator("main")).toContainText("Cover lesson assigned");
    expect(errors).toEqual([]);
  } finally {
    await sql`delete from cover_assignments where on_date = ${day} and absent_teacher_id = ${pick.emp}`;
    await sql`delete from staff_attendance where employee_id = ${pick.emp} and on_date = ${day} and source = 'leave'`;
    await sql`delete from leave_requests where id = ${leaveId}`;
    await sql.end();
  }
});
