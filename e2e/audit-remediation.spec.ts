import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { signIn } from "./helpers";

const connect = () => postgres(process.env.DATABASE_URL ?? "postgres://schoolpay:schoolpay@localhost/schoolpay", { max: 1 });

test("audit remediation: a denied report grant blocks the page and both exports", async ({ page }) => {
  const sql = connect();
  const [teacher] = await sql<{ school_id: number }[]>`select school_id from users where email = 'teacher@cedar.edu.pk'`;
  const [old] = await sql<{ allowed: boolean }[]>`select allowed from role_permissions where school_id = ${teacher.school_id} and role = 'teacher' and permission = 'reports.view'`;
  try {
    await signIn(page, "teacher@cedar.edu.pk");
    expect((await page.request.get("/reports/attendance/export")).status()).toBe(200);
    await sql`insert into role_permissions (school_id, role, permission, allowed) values (${teacher.school_id}, 'teacher', 'reports.view', false)
      on conflict (school_id, role, permission) do update set allowed = excluded.allowed`;
    expect((await page.request.get("/reports/attendance/export")).status()).toBe(403);
    expect((await page.request.get("/reports/attendance/pdf")).status()).toBe(403);
    await page.goto("/reports/attendance");
    await expect(page.locator("main")).not.toContainText("Download PDF");
  } finally {
    if (old) await sql`update role_permissions set allowed = ${old.allowed} where school_id = ${teacher.school_id} and role = 'teacher' and permission = 'reports.view'`;
    else await sql`delete from role_permissions where school_id = ${teacher.school_id} and role = 'teacher' and permission = 'reports.view'`;
    await sql.end();
  }
});

test("audit remediation: an applicant can submit corrections only through verified access", async ({ page }) => {
  const sql = connect();
  const email = `audit-${Date.now()}@example.test`;
  const ref = `AUDIT-${Date.now()}`;
  const [school] = await sql<{ id: number; slug: string }[]>`select id, slug from schools where id = 1`;
  const [app] = await sql<{ id: number }[]>`insert into applications (school_id, ref_no, student_name, guardian_name, guardian_email, status, decision_note)
    values (${school.id}, ${ref}, 'Test Applicant', 'Test Guardian', ${email}, 'changes_requested', 'Please correct the contact details.') returning id`;
  try {
    await page.goto("/apply/status");
    await page.getByLabel("School code").fill(school.slug);
    await page.getByLabel("Application reference").fill(ref);
    await page.getByLabel("Guardian email").fill(email);
    await page.getByRole("button", { name: "Email an access code" }).click();
    await expect(page.getByText(/sign-in code was requested/)).toBeVisible();
    const [message] = await sql<{ body: string }[]>`select body from notification_deliveries where recipient = ${email} and category = 'admissions'`;
    const code = message.body.match(/\b[a-f0-9]{32}\b/)?.[0];
    expect(code).toBeTruthy();
    await page.getByLabel("Access code").fill(code!);
    await page.getByRole("button", { name: "View application" }).click();
    await expect(page.getByText("Please correct the contact details.")).toBeVisible();
    await page.getByLabel("Response to the school").fill("The original contact is correct. Please call after noon.");
    await page.getByRole("button", { name: "Send corrections" }).click();
    await expect(page.getByText(/back under review/)).toBeVisible();
    const [status] = await sql`select status from applications where id = ${app.id}`;
    expect(status.status).toBe("under_review");
  } finally {
    await sql`delete from notification_deliveries where recipient = ${email}`;
    await sql`delete from applications where id = ${app.id}`;
    await sql.end();
  }
});

test("audit remediation: requested backup never appears as verified", async ({ page }) => {
  const sql = connect();
  try {
    await signIn(page, "admin@cedar.edu.pk");
    await page.goto("/admin/settings/backup");
    await page.getByRole("button", { name: "Request backup" }).click();
    await expect(page.getByText(/Backup requested/)).toBeVisible();
    await expect(page.getByText("No verified backups are available.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Request restore" })).toHaveCount(0);
    const [request] = await sql`select status from tenant_backups where school_id = 1 order by id desc limit 1`;
    expect(request.status).toBe("requested");
  } finally {
    await sql`delete from tenant_backups where school_id = 1 and status = 'requested'`;
    await sql.end();
  }
});

test("audit remediation: signed GPS events are verified and deduplicated", async ({ request }) => {
  const { createHmac } = await import("node:crypto");
  const keys = JSON.parse(process.env.DEVICE_BRIDGE_KEYS ?? "{}") as Record<string, string>;
  const sql = connect();
  const [vehicle] = await sql<{ id: number; slug: string; gps_device_id: string }[]>`select v.id, s.slug, v.gps_device_id
    from vehicles v join schools s on s.id = v.school_id where v.school_id = 1 and v.gps_device_id <> '' and v.status = 'active' limit 1`;
  const secret = keys[vehicle.slug];
  test.skip(!secret, "A disposable bridge key is required for this check.");
  const id = `audit-gps-${Date.now()}`;
  const observedAt = new Date().toISOString();
  const body = JSON.stringify({ kind: "gps", school: vehicle.slug, device: vehicle.gps_device_id, id, observedAt, latitude: 31.5, longitude: 74.3, speed: 20 });
  const timestamp = String(Date.now());
  const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  const headers = { "content-type": "application/json", "x-device-timestamp": timestamp, "x-device-signature": signature };
  try {
    expect((await request.post("/api/device-events", { headers, data: body + " " })).status()).toBe(401);
    const first = await request.post("/api/device-events", { headers, data: body });
    expect(await first.json()).toEqual({ outcome: "applied" });
    const repeat = await request.post("/api/device-events", { headers, data: body });
    expect(await repeat.json()).toEqual({ outcome: "duplicate" });
    const count = await sql`select id from device_events where external_id = ${id}`;
    expect(count).toHaveLength(1);
  } finally {
    await sql`delete from device_events where external_id = ${id}`;
    await sql.end();
  }
});

test("audit remediation: support keeps a downloadable file attached to the ticket", async ({ page }) => {
  const sql = connect();
  const subject = `Audit attachment ${Date.now()}`;
  try {
    await signIn(page, "parent@cedar.edu.pk");
    await page.goto("/support/new");
    await page.getByLabel("Category").selectOption("general");
    await page.getByLabel("Subject").fill(subject);
    await page.getByLabel("Description").fill("Please check the attached sample document for this ticket.");
    await page.locator('input[type="file"]').setInputFiles({ name: "receipt.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\nDemo\n%%EOF") });
    await Promise.all([page.waitForURL(/\/support\/\d+\?created=1/, { timeout: 30_000 }),
      page.getByRole("button", { name: "Submit ticket" }).click()]);
    const file = page.getByRole("link", { name: "receipt.pdf" });
    await expect(async () => { await page.reload(); await expect(file).toBeVisible({ timeout: 1000 }); }).toPass(); // after the malware scan
    const response = await page.request.get((await file.getAttribute("href"))!);
    expect(response.status()).toBe(200);
    expect((await response.body()).toString()).toContain("%PDF-1.4");
  } finally {
    await sql`delete from support_tickets where subject = ${subject}`;
    await sql.end();
  }
});

test("audit remediation: subscription request waits for recorded settlement", async ({ browser }) => {
  const sql = connect();
  const [original] = await sql<{ plan_id: number; amount: number; status: string; billing_cycle: string; renews_on: string }[]>`
    select plan_id, amount, status, billing_cycle, renews_on::text from subscriptions where school_id = 1`;
  const nextCycle = original.billing_cycle === "yearly" ? "monthly" : "yearly";
  const [school] = await sql<{ status: string; plan_id: number }[]>`select status, plan_id from schools where id = 1`;
  let invoiceId: number | undefined;
  try {
    const admin = await browser.newPage();
    await signIn(admin, "admin@cedar.edu.pk");
    await admin.goto("/admin/billing");
    await admin.locator("#cycle").selectOption(nextCycle);
    await admin.locator('input[name="terms"]').check();
    await Promise.all([admin.waitForURL(/done=SP-INV/), admin.getByRole("button", { name: "Review and confirm checkout" }).click()]);
    await expect(admin.getByText(/awaiting settlement/)).toBeVisible();
    const [pending] = await sql<{ id: number; invoice_no: string; status: string }[]>`
      select id, invoice_no, status from platform_invoices where school_id = 1 and requested_plan_id is not null order by id desc limit 1`;
    invoiceId = pending.id;
    expect(pending.status).toBe("open");
    const [stillCurrent] = await sql`select billing_cycle, renews_on::text from subscriptions where school_id = 1`;
    expect(stillCurrent).toMatchObject({ billing_cycle: original.billing_cycle, renews_on: original.renews_on });
    const operator = await browser.newPage();
    await signIn(operator, "super@schoolpay.pk");
    await operator.goto("/platform/billing?school=1");
    const row = operator.getByRole("row", { name: new RegExp(pending.invoice_no) });
    await row.getByRole("textbox", { name: /Settlement reference/ }).fill("TEST-VERIFIED-SETTLEMENT");
    await Promise.all([operator.waitForURL(/invoice=paid/), row.getByRole("button", { name: "Record settlement" }).click()]);
    const [paid] = await sql`select status, settlement_reference from platform_invoices where id = ${invoiceId}`;
    expect(paid).toMatchObject({ status: "paid", settlement_reference: "TEST-VERIFIED-SETTLEMENT" });
    const [updated] = await sql`select billing_cycle from subscriptions where school_id = 1`;
    expect(updated.billing_cycle).toBe(nextCycle);
  } finally {
    if (invoiceId) await sql`delete from platform_invoices where id = ${invoiceId}`;
    await sql`update subscriptions set plan_id = ${original.plan_id}, amount = ${original.amount}, status = ${original.status},
      billing_cycle = ${original.billing_cycle}, renews_on = ${original.renews_on} where school_id = 1`;
    await sql`update schools set status = ${school.status}, plan_id = ${school.plan_id} where id = 1`;
    await sql.end();
  }
});

test("audit remediation: mapped biometric punches update attendance without importing an unknown person", async ({ page, request }) => {
  const { createHmac } = await import("node:crypto");
  const keys = JSON.parse(process.env.DEVICE_BRIDGE_KEYS ?? "{}") as Record<string, string>;
  test.skip(!keys.cedar, "A disposable bridge key is required for this check.");
  const sql = connect();
  const [device] = await sql<{ id: number; serial_no: string; verified_import_at: Date | null; last_sync_at: Date | null; status: string }[]>`
    select id, serial_no, verified_import_at, last_sync_at, status from biometric_devices where school_id = 1 order by id limit 1`;
  const tag = `audit-biometric-${Date.now()}`;
  const [employee] = await sql<{ id: number }[]>`insert into employees (school_id, employee_no, name, designation, department, joined_on)
    values (1, ${tag}, 'Device audit staff', 'Teacher', 'Academics', current_date) returning id`;
  const punch = async (id: string, person: string, direction: "in" | "out", observedAt: string) => {
    const data = JSON.stringify({ kind: "biometric", school: "cedar", device: device.serial_no, id, person, direction, observedAt });
    const timestamp = String(Date.now());
    const signature = createHmac("sha256", keys.cedar).update(`${timestamp}.${data}`).digest("hex");
    const response = await request.post("/api/device-events", { data, headers: {
      "content-type": "application/json", "x-device-timestamp": timestamp, "x-device-signature": signature,
    } });
    return response.json();
  };
  try {
    await signIn(page, "admin@cedar.edu.pk");
    await page.goto(`/admin/devices?map=${device.id}`);
    await page.getByLabel("Terminal person code").fill(tag);
    await page.getByLabel("Employee", { exact: true }).selectOption(String(employee.id));
    await page.getByRole("button", { name: "Save mapping" }).click();
    await expect(page.getByText("Staff mapping saved.")).toBeVisible();
    const observed = new Date(Date.now() - 60_000).toISOString();
    expect(await punch(tag + "-unknown", tag + "-unknown", "in", observed)).toEqual({ outcome: "unmatched_person" });
    expect(await punch(tag + "-in", tag, "in", observed)).toEqual({ outcome: "applied" });
    expect(await punch(tag + "-in", tag, "in", observed)).toEqual({ outcome: "duplicate" });
    expect(await punch(tag + "-out", tag, "out", new Date().toISOString())).toEqual({ outcome: "applied" });
    const rows = await sql`select source, check_in, check_out from staff_attendance where employee_id = ${employee.id}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: "biometric", check_in: expect.any(String), check_out: expect.any(String) });
  } finally {
    await sql`delete from device_events where school_id = 1 and external_id like ${tag + "%"}`;
    await sql`delete from employees where id = ${employee.id}`;
    await sql`update biometric_devices set verified_import_at = ${device.verified_import_at}, last_sync_at = ${device.last_sync_at},
      status = ${device.status} where id = ${device.id}`;
    await sql.end();
  }
});
