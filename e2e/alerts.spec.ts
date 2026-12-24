/** Email and WhatsApp alerts: preferences, opt-in, the delivery queue and the admin log. Runs in demo mode (no provider keys). */
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { signIn, trackErrors } from "./helpers";

const db = () => postgres(process.env.DATABASE_URL ?? "postgres://schoolpay:schoolpay@localhost/schoolpay", { onnotice: () => {}, max: 1 });

test("a parent opts in to WhatsApp, and school updates queue as email and WhatsApp alerts", async ({ page }) => {
  const sql = db();
  const [{ id: parentId }] = await sql<{ id: number }[]>`select id from users where email = 'parent@cedar.edu.pk'`;
  try {
    const errors = trackErrors(page);
    await signIn(page, "parent@cedar.edu.pk");
    await page.goto("/notifications");
    await page.getByRole("link", { name: "Alert settings" }).click();
    await expect(page.getByRole("heading", { name: "Alert settings" })).toBeVisible();

    // A bad number is refused and nothing is saved.
    await page.getByLabel("WhatsApp", { exact: false }).first().check();
    await page.fill("#whatsapp_number", "12");
    await page.getByRole("button", { name: "Save alert settings" }).click();
    await expect(page.getByText("Enter a WhatsApp number with country code")).toBeVisible();

    await page.locator('input[name="email"]').check();
    await page.locator('input[name="whatsapp"]').check();
    await page.fill("#whatsapp_number", "0300 1234567");
    await page.getByLabel("Homework and learning resources on WhatsApp").check();
    await page.getByRole("button", { name: "Save alert settings" }).click();
    await expect(page.getByText("Alert settings saved.")).toBeVisible();
    const [s] = await sql<{ whatsapp: boolean; whatsapp_number: string; whatsapp_categories: string[] }[]>`select whatsapp, whatsapp_number, whatsapp_categories from notification_settings where user_id = ${parentId}`;
    expect(s.whatsapp).toBe(true);
    expect(s.whatsapp_number).toBe("0300 1234567");
    expect(s.whatsapp_categories).toContain("homework");

    // The test alert goes through both channels right away (demo mode: logged, not sent).
    await page.getByRole("button", { name: "Send me a test alert" }).click();
    await expect(page.getByText("Test alert sent.")).toBeVisible();
    await expect(page.getByTestId("my-deliveries")).toContainText("WhatsApp");
    await expect(page.getByTestId("my-deliveries")).toContainText("Demo (not sent)");

    // Any school update about fees now fans out to the parent's channels.
    await sql`insert into notifications (user_id, title, body, link) values (${parentId}, 'Fee voucher issued', 'E2E voucher', '/parent/fees')`;
    const rows = await sql<{ channel: string; recipient: string; category: string }[]>`select channel, recipient, category from notification_deliveries where user_id = ${parentId} and notification_id = (select max(id) from notifications where user_id = ${parentId} and body = 'E2E voucher') order by channel`;
    expect(rows).toEqual([{ channel: "email", recipient: "parent@cedar.edu.pk", category: "fees" }, { channel: "whatsapp", recipient: "0300 1234567", category: "fees" }]);
    // The next signed-in page load drains the queue in the background.
    await page.waitForTimeout(4500);
    await page.goto("/notifications");
    await expect.poll(async () => (await sql`select 1 from notification_deliveries where user_id = ${parentId} and title = 'Fee voucher issued' and status = 'demo' and created_at > now() - interval '2 minutes'`).length, { timeout: 15_000 }).toBe(2);
    await page.goto("/account/notifications");
    await expect(page.getByTestId("my-deliveries")).toContainText("Fee voucher issued");
    expect(errors).toEqual([]);
  } finally {
    await sql`delete from notification_settings where user_id = ${parentId}`;
    await sql`delete from notifications where user_id = ${parentId} and (title = 'Test alert' or body = 'E2E voucher')`;
    await sql.end();
  }
});

test("admin sees the delivery log and can switch WhatsApp off for the school", async ({ page }) => {
  const sql = db();
  const [{ school_id }] = await sql<{ school_id: number }[]>`select school_id from users where email = 'admin@cedar.edu.pk'`;
  const [{ id: parentId }] = await sql<{ id: number }[]>`select id from users where email = 'parent@cedar.edu.pk'`;
  try {
    await sql`insert into notification_settings (user_id, email, whatsapp) values (${parentId}, true, true) on conflict (user_id) do update set email = true, whatsapp = true`;
    const errors = trackErrors(page);
    await signIn(page, "admin@cedar.edu.pk");
    await page.goto("/admin/notifications#alerts");
    await expect(page.locator("#alerts")).toContainText("Email and WhatsApp alerts");
    await page.locator('#alerts input[name="whatsapp"]').uncheck();
    await page.getByRole("button", { name: "Save channels" }).click();
    await expect(page.getByText("Alert channels saved.")).toBeVisible();
    await sql`insert into notifications (user_id, title, body, link) values (${parentId}, 'Results published', 'E2E results', '/parent/results')`;
    const rows = await sql<{ channel: string }[]>`select channel from notification_deliveries where user_id = ${parentId} and title = 'Results published' and created_at > now() - interval '2 minutes'`;
    expect(rows.map((r) => r.channel)).toEqual(["email"]);
    await page.getByRole("button", { name: "Send queued now" }).click();
    await expect(page.getByTestId("delivery-log")).toContainText("Results published");
    expect(errors).toEqual([]);
  } finally {
    await sql`delete from school_settings where school_id = ${school_id} and key = 'notifications'`;
    await sql`delete from notification_settings where user_id = ${parentId}`;
    await sql`delete from notifications where body = 'E2E results'`;
    await sql.end();
  }
});
