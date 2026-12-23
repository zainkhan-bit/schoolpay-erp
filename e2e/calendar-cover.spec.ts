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
  // Deterministic fixture: add a period for another teacher while the demo substitute is free.
  const [pick] = await sql<{ day: string; emp: number; name: string; school: number; period: number; slot: number }[]>`
    with day as (
      select d::date as on_date from generate_series(current_date + 2, current_date + 14, '1 day') d
      where extract(isodow from d) between 1 and 5
        and not exists (select 1 from calendar_events c where c.school_id = 1 and c.kind = 'holiday' and d::date between c.starts_at::date and coalesce(c.ends_at, c.starts_at)::date) order by d limit 1
    ), lesson as (
      select ts.section_id, e.id as teacher_id, e.name, e.school_id, ts.room
      from timetable_slots ts join employees e on e.id = ts.teacher_id
      where e.school_id = 1 and e.id <> 1 and e.status = 'active' order by ts.id limit 1
    ), fixture as (
      insert into timetable_slots (section_id, day_of_week, period, starts_at, ends_at, subject_id, teacher_id, room)
      select lesson.section_id, extract(isodow from day.on_date)::int, 8, '13:15', '13:50', 1, lesson.teacher_id, lesson.room from day, lesson
      returning id
    )
    select day.on_date::text as day, lesson.teacher_id as emp, lesson.name, lesson.school_id as school, 8 as period, fixture.id as slot from day, lesson, fixture`;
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
    await sql`delete from timetable_slots where id = ${pick.slot}`;
    await sql.end();
  }
});
