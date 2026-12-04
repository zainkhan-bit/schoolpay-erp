import { expect, test } from "@playwright/test";
import { trackErrors } from "./helpers";

test("public pages load", async ({ page }) => {
  const errors = trackErrors(page);
  for (const p of ["/", "/features", "/pricing", "/about", "/contact", "/demo", "/help", "/privacy", "/terms", "/register", "/login"]) {
    const r = await page.goto(p);
    expect(r?.status(), p).toBe(200);
    await expect(page.locator("h1").first()).toBeVisible();
  }
  const missing = await page.goto("/this-page-does-not-exist");
  expect(missing?.status()).toBe(404);
  expect(errors).toEqual([]);
});

test("contact form validates and sends", async ({ page }) => {
  await page.goto("/contact");
  await page.waitForLoadState("networkidle");
  await page.fill("#name", "Test Visitor");
  await page.fill("#email", `visitor${Date.now()}@example.com`);
  await page.fill("#message", "We would like to know about transport tracking.");
  await Promise.all([page.waitForURL(/sent=1/), page.click('button:has-text("Send message")')]);
  await expect(page.getByText("We’ve received your message")).toBeVisible();
});
