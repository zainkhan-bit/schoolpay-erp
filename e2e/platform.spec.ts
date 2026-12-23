import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("super admin provisions, suspends and reactivates a school", async ({ browser }) => {
  const admin = await browser.newPage();
  await signIn(admin, "super@schoolpay.pk");
  await admin.goto("/platform/schools/new");
  await admin.waitForLoadState("networkidle");
  const stamp = Date.now().toString().slice(-6);
  const name = `E2E School ${stamp}`;
  await admin.fill("#school_name", name);
  await admin.fill("#city", "Lahore");
  await admin.fill("#admin_name", "E2E Principal");
  await admin.fill("#admin_email", `principal${stamp}@e2e.test`);
  await Promise.all([admin.waitForURL(/created=1/), admin.click('button:has-text("Create school")')]);
  // The one-time link is on the page for the person who made it, never in the address.
  expect(admin.url()).not.toContain("token");
  const invite = await admin.locator("code", { hasText: "/reset-password?token=" }).textContent();

  const principal = await browser.newPage();
  await principal.goto(invite!);
  await principal.fill("#password", "E2ePrincipal#2026");
  await principal.fill("#confirm", "E2ePrincipal#2026");
  await principal.click("button[type=submit]");
  await principal.waitForTimeout(1000);
  await signIn(principal, `principal${stamp}@e2e.test`, "E2ePrincipal#2026");
  // first sign-in shows the onboarding welcome, then the workspace
  expect(new URL(principal.url()).pathname).toBe("/welcome");
  await Promise.all([principal.waitForURL((u) => u.pathname === "/admin"), principal.click("button:has-text('Go to my workspace')")]);

  // a new school starts with sensible staff permissions (teachers can mark attendance, not collect fees)
  await principal.goto("/admin/roles?role=teacher");
  await expect(principal.locator('input[name=perm][value="attendance.mark"]')).toBeChecked();
  await expect(principal.locator('input[name=perm][value="fees.collect"]:checked')).toHaveCount(0);
  await principal.goto("/admin/roles?role=accountant");
  await expect(principal.locator('input[name=perm][value="fees.collect"]')).toBeChecked();

  await admin.click('summary:has-text("Suspend")');
  await admin.fill("#reason", "End-to-end test");
  await admin.fill("#confirm", name);
  await Promise.all([admin.waitForURL(/status=suspended/), admin.click('button:has-text("Suspend school")')]);
  await principal.goto("/admin");
  expect(principal.url()).toMatch(/\/(login|session-expired)/);

  await Promise.all([admin.waitForURL(/status=active/), admin.click('button:has-text("Reactivate school")')]);
});
