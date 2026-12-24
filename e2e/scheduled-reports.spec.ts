import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { signIn } from "./helpers";

test("scheduled report queues one delivery per eligible account and links to fixed dates", async ({ page }) => {
  const secret = process.env.CRON_SECRET;
  test.skip(!secret, "Scheduled reports integration requires a test CRON_SECRET.");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  const [{ school_id: schoolId, id: adminId }] = await sql<{ school_id: number; id: number }[]>`
    select school_id, id from users where email = 'admin@cedar.edu.pk'`;
  const [old] = await sql<{ value: string; updated_at: Date }[]>`
    select value::text, updated_at from school_settings where school_id = ${schoolId} and key = 'scheduled_report'`;
  try {
    const [{ day, time }] = await sql<{ day: string; time: string }[]>`
      select trim(to_char(now() at time zone 'Asia/Karachi' - interval '5 minutes', 'Day')) as day,
        to_char(now() at time zone 'Asia/Karachi' - interval '5 minutes', 'HH24:MI') as time`;
    const [{ id: foreignId }] = await sql<{ id: number }[]>`select id from users where school_id <> ${schoolId} limit 1`;
    await sql`insert into school_settings (school_id, key, value, updated_at)
      values (${schoolId}, 'scheduled_report', ${sql.json({ active: true, day, time, reports: ["fees"], recipientIds: [adminId, foreignId] })}, now() - interval '1 hour')
      on conflict (school_id, key) do update set value = excluded.value, updated_at = excluded.updated_at`;
    await sql`insert into notification_settings (user_id, email) values (${adminId}, true) on conflict (user_id) do update set email = true`;
    const url = "/api/cron/notifications";
    expect((await page.request.get(url)).status()).toBe(401);
    const options = { headers: { Authorization: `Bearer ${secret}` } };
    const responses = await Promise.all([page.request.get(url, options), page.request.get(url, options)]);
    for (const response of responses) expect(response.status(), await response.text()).toBe(200);
    const deliveries = await sql<{ id: number; user_id: number; status: string; link: string; date_from: string; date_to: string }[]>`
      select d.id, d.user_id, d.status, d.link, r.date_from::text, r.date_to::text
      from scheduled_report_runs r join notification_deliveries d on d.report_run_id = r.id
      where r.school_id = ${schoolId} and r.created_at > now() - interval '1 hour'`;
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]).toMatchObject({ user_id: adminId, status: "demo" });
    expect(await sql`select 1 from notifications where user_id = ${adminId} and link = ${deliveries[0].link}`).toHaveLength(1);
    await signIn(page, "admin@cedar.edu.pk");
    await page.goto(deliveries[0].link);
    await expect(page.getByRole("link", { name: "Fee collection" })).toHaveAttribute("href",
      `/reports/fees?from=${deliveries[0].date_from}&to=${deliveries[0].date_to}`);
    await page.goto("/admin/reports");
    await expect(page.getByText(/· Demo/)).toBeVisible();
  } finally {
    await sql`delete from notification_settings where user_id = ${adminId}`;
    await sql`delete from notifications where user_id = ${adminId} and category = 'reports'`;
    await sql`delete from scheduled_report_runs where school_id = ${schoolId} and created_at > now() - interval '1 hour'`;
    if (old) await sql`update school_settings set value = ${old.value}::jsonb, updated_at = ${old.updated_at} where school_id = ${schoolId} and key = 'scheduled_report'`;
    else await sql`delete from school_settings where school_id = ${schoolId} and key = 'scheduled_report'`;
    await sql.end();
  }
});
