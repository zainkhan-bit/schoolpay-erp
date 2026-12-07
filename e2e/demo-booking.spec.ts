import { expect, test } from "@playwright/test";
import { signIn, trackErrors } from "./helpers";

test("a school books a demo on the website and the super admin works through it", async ({ browser }) => {
  const visitor = await browser.newPage();
  const errors = trackErrors(visitor);
  const stamp = Date.now().toString().slice(-6);
  const school = `Demo Booking School ${stamp}`;

  // the website header leads to the booking form
  await visitor.goto("/");
  await Promise.all([visitor.waitForURL(/\/demo$/), visitor.locator("header").getByRole("link", { name: "Book a demo" }).click()]);
  await visitor.fill("#name", "Ayesha Malik");
  await visitor.fill("#school_name", school);
  await visitor.fill("#city", "Rawalpindi");
  await visitor.fill("#phone", "0300 1234567");
  await visitor.fill("#email", `demo${stamp}@e2e.test`);
  const day = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  await visitor.fill("#preferred_date", day);
  await visitor.selectOption("#preferred_slot", { index: 1 });
  await visitor.fill("#message", "About 600 students, we want online fee payments.");
  await Promise.all([visitor.waitForURL(/sent=1/), visitor.click('button:has-text("Book my demo")')]);
  await expect(visitor.getByText("We’ll call or email you within one working day")).toBeVisible();

  // a booking without a phone number is refused by the server
  await visitor.goto("/demo");
  await visitor.evaluate(() => document.querySelectorAll("input").forEach((i) => i.removeAttribute("required")));
  await visitor.fill("#name", "No Phone");
  await visitor.fill("#school_name", "No Phone School");
  await visitor.fill("#city", "Lahore");
  await visitor.fill("#email", `nophone${stamp}@e2e.test`);
  await Promise.all([visitor.waitForURL(/error=phone/), visitor.click('button:has-text("Book my demo")')]);

  const admin = await browser.newPage();
  await signIn(admin, "super@schoolpay.pk");
  await admin.goto("/platform/demo-requests");
  const row = admin.locator("li", { hasText: school });
  await expect(row).toContainText("Rawalpindi");
  await expect(row).toContainText("Morning");
  await expect(row).toContainText("New");
  await row.getByRole("link", { name: "Open →" }).click();
  await admin.waitForURL(/open=\d+/);
  await expect(admin.getByRole("link", { name: "0300 1234567" })).toHaveAttribute("href", "tel:03001234567");
  await admin.selectOption("#status", "scheduled");
  await admin.fill("#notes", "Called, demo fixed on Google Meet");
  await Promise.all([admin.waitForURL(/saved=1/), admin.click('button:has-text("Save")')]);
  await expect(admin.getByText("Request updated.")).toBeVisible();
  await expect(admin.locator("li", { hasText: school })).toContainText("Scheduled");
  await expect(admin.locator("#notes")).toHaveValue("Called, demo fixed on Google Meet");

  // the platform overview counts new demo bookings
  await admin.goto("/platform");
  await expect(admin.getByText("new demo bookings")).toBeVisible();
  expect(errors).toEqual([]);
});
