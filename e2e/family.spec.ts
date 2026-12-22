import { expect, test } from "@playwright/test";
import { signIn, trackErrors } from "./helpers";
import { choose } from "./online-school";

test("parent pays an invoice online and gets a receipt", async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page, "parent@cedar.edu.pk");
  await page.goto("/parent/fees");
  const pay = page.locator('a:has-text("Pay PKR")').first();
  test.skip(!(await pay.count()), "No open invoice in the demo data");
  await pay.click();
  await page.waitForURL(/\/parent\/fees\/pay\//);
  await page.waitForLoadState("networkidle");
  await choose(page, "JazzCash Checkout");
  await Promise.all([page.waitForURL(/provider\?intent=/), page.click('button:has-text("Continue to payment")')]);
  await Promise.all([page.waitForURL(/failed=1/), page.click('button:has-text("Simulate a declined")')]);
  await expect(page.getByText("declined the payment")).toBeVisible();
  await choose(page, "Easypaisa Checkout");
  await Promise.all([page.waitForURL(/provider\?intent=/), page.click('button:has-text("Continue to payment")')]);
  await Promise.all([page.waitForURL(/\/receipts\/RCPT-\d+\?new=1/), page.click('button:has-text("Approve payment")')]);
  await expect(page.getByText("Payment recorded")).toBeVisible();
  expect(errors).toEqual([]);
});

test("parent requests leave and the class teacher approves it", async ({ browser }) => {
  const parent = await browser.newPage();
  await signIn(parent, "parent@cedar.edu.pk");
  await parent.goto("/parent/attendance?child=526");
  await parent.waitForLoadState("networkidle");
  const day = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
  await parent.fill("#from_date", day);
  await parent.fill("#to_date", day);
  await parent.fill("#reason", "Doctor appointment in the morning");
  await Promise.all([parent.waitForURL(/requested=1/), parent.click('button:has-text("Send request")')]);

  const teacher = await browser.newPage();
  await signIn(teacher, "teacher@cedar.edu.pk");
  await teacher.goto("/teacher/attendance");
  await expect(teacher.getByText("Doctor appointment in the morning")).toBeVisible();
  const row = teacher.locator("li", { hasText: "Doctor appointment in the morning" });
  await Promise.all([teacher.waitForURL(/leave=approved/), row.locator('button:has-text("Approve")').click()]);
});

test("student submits homework", async ({ page }) => {
  await signIn(page, "student@cedar.edu.pk");
  await page.goto("/student/homework");
  const open = page.locator('main a[href*="open="]', { hasText: /^Open$/ }).first();
  test.skip(!(await open.count()), "No open homework");
  await open.click();
  await page.waitForURL(/open=/);
  await page.waitForLoadState("networkidle");
  await Promise.all([page.waitForURL(/error=empty/), page.click('button:has-text("Submit work")')]);
  await page.waitForLoadState("networkidle");
  await page.fill("#content", "Answers: 1) 42 2) x = 7");
  await Promise.all([page.waitForURL(/submitted=/), page.click('button:has-text("Submit work")')]);
  await expect(page.getByText("Submitted. Your teacher has been notified.")).toBeVisible();
});
