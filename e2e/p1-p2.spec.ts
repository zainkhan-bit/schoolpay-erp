import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { signIn } from "./helpers";
import { applyStudentRetention } from "../src/lib/student-retention";

const connect = () => postgres(process.env.DATABASE_URL!, { max: 1 });

test("statement preview posts exact tenant matches once", async ({ page }) => {
  const db = connect();
  const reference = `bank-test-${Date.now()}`;
  const receipt = `test-${Date.now()}`;
  const [payment] = await db<{ id: number }[]>`
    insert into payments (school_id, student_id, receipt_no, amount, method, reference, status)
    select school_id, id, ${receipt}, 100.75, 'bank', ${reference}, 'completed'
    from students where school_id = 1 order by id limit 1 returning id`;
  try {
    await signIn(page, "admin@cedar.edu.pk");
    await page.goto("/accountant/reconciliation/import");
    await page.getByLabel("Statement CSV").setInputFiles({
      name: "bank.csv", mimeType: "text/csv", buffer: Buffer.from(`reference,amount\n${reference},100.75\n${reference},100.76`),
    });
    await page.getByRole("button", { name: "Preview matches" }).click();
    await expect(page.getByText("Ready to match")).toBeVisible();
    await expect(page.getByText("No exact match")).toBeVisible();
    const [before] = await db`select reconciled from payments where id = ${payment.id}`;
    expect(before.reconciled).toBe(false);
    await page.getByRole("button", { name: "Reconcile exact matches" }).click();
    await expect(page.getByText("1 payments marked as matched.")).toBeVisible();
    const [after] = await db`select reconciled from payments where id = ${payment.id}`;
    expect(after.reconciled).toBe(true);
  } finally {
    await db`delete from payments where id = ${payment.id}`;
    await db.end();
  }
});

test("retention respects tenant opt-in, cutoff, and individual records on hold", async () => {
  const db = connect();
  const prefix = `retention-test-${Date.now()}`;
  const [previous] = await db`select value from school_settings where school_id = 1 and key = 'security'`;
  try {
    await db`insert into school_settings (school_id, key, value)
      values (1, 'security', '{"retentionYears":3,"automaticRetention":true}')
      on conflict (school_id,key) do update set value = excluded.value`;
    await db`insert into students (school_id, admission_no, full_name, status, date_of_birth, address, archived_at, retention_hold)
      values (1, ${prefix + "-eligible"}, 'Test Student', 'graduated', '2000-01-01', 'Test Street', now() - interval '4 years', false),
      (1, ${prefix + "-held"}, 'Held Student', 'graduated', '2000-01-01', 'Test Street', now() - interval '4 years', true),
      (1, ${prefix + "-recent"}, 'Recent Student', 'graduated', '2000-01-01', 'Test Street', now() - interval '1 year', false),
      (2, ${prefix + "-optout"}, 'Other Student', 'graduated', '2000-01-01', 'Test Street', now() - interval '4 years', false)`;
    expect(await applyStudentRetention(db)).toBe(1);
    expect(await applyStudentRetention(db)).toBe(0);
    const records = await db`select admission_no, full_name, address, date_of_birth, retention_applied_at
      from students where admission_no like ${prefix + "%"} order by admission_no`;
    expect(records[0]).toMatchObject({ full_name: "Archived student", address: "", date_of_birth: null });
    expect(records[0].retention_applied_at).toBeTruthy();
    expect(records.slice(1).map(row => row.full_name)).toEqual(["Held Student", "Other Student", "Recent Student"]);
  } finally {
    await db`delete from students where admission_no like ${prefix + "%"}`;
    if (previous) await db`update school_settings set value = ${db.json(previous.value)} where school_id = 1 and key = 'security'`;
    else await db`delete from school_settings where school_id = 1 and key = 'security'`;
    await db.end();
  }
});

test("changing to Urdu updates keyboard controls and layout direction", async ({ page }) => {
  const db = connect();
  const email = "admin@cedar.edu.pk";
  const [before] = await db`select locale from users where email = ${email}`;
  try {
    await signIn(page, email);
    await page.goto("/account/language");
    await page.getByRole("radio", { name: /Urdu/ }).check();
    await page.getByRole("button", { name: "Save preference" }).click();
    await expect(page.getByRole("heading", { name: "اپنی زبان منتخب کریں" })).toBeVisible();
    await expect(page.locator(".app-shell")).toHaveAttribute("dir", "rtl");
    await expect(page.locator(".app-shell")).toHaveAttribute("lang", "ur");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "مینو کھولیں" }).click();
    await expect(page.getByRole("dialog", { name: "رہنمائی کا مینو" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "مینو کھولیں" })).toBeFocused();
  } finally {
    await db`update users set locale = ${before.locale} where email = ${email}`;
    await db.end();
  }
});
