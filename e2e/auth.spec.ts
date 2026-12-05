import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { totpCode } from "../src/lib/totp";
import { PASSWORD, signIn, trackErrors } from "./helpers";

const EMAIL = "library@cedar.edu.pk";
const db = () => postgres(process.env.DATABASE_URL ?? "postgres://schoolpay:schoolpay@localhost/schoolpay", { onnotice: () => {}, max: 1 });

async function passwordStep(page: Page) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await Promise.all([page.waitForURL((u) => u.pathname.startsWith("/verify")), page.click("button[type=submit]")]);
}
async function submitCode(page: Page, code: string) {
  await page.fill("#code", code);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/verify")), page.click('button:has-text("Verify identity")')]);
}

test("authenticator app, backup codes and email fallback protect sign-in", async ({ page }) => {
  const errors = trackErrors(page);
  try {
    await signIn(page, EMAIL);
    await page.goto("/account/authenticator");
    await page.click('button:has-text("Start setup")');
    const key = (await page.getByTestId("totp-key").innerText()).replace(/\s/g, "");
    expect(key).toMatch(/^[A-Z2-7]{32}$/);
    await expect(page.getByRole("img", { name: /QR code/ })).toBeVisible();
    await page.fill("#code", "000000");
    await page.click('button:has-text("Turn on authenticator app")');
    await expect(page.getByText("That code is not correct")).toBeVisible();
    await page.fill("#code", totpCode(key));
    await page.click('button:has-text("Turn on authenticator app")');
    await expect(page.getByRole("list", { name: "Backup codes" }).locator("li")).toHaveCount(10);
    const codes = await page.getByRole("list", { name: "Backup codes" }).locator("li").allInnerTexts();
    expect(codes).toHaveLength(10);

    // Password alone is no longer enough: the app is asked for first.
    await passwordStep(page);
    await expect(page.getByText("Open your authenticator app")).toBeVisible();
    await page.fill("#code", "111111");
    await page.click('button:has-text("Verify identity")');
    await expect(page.getByText(/tries left/)).toBeVisible();
    await page.click('a:has-text("Use a backup code")');
    await expect(page.getByLabel("Backup code")).toBeVisible();
    await submitCode(page, codes[0]);
    await page.goto("/account");
    await expect(page.getByText("9 left")).toBeVisible();

    // A used backup code cannot be used twice; the next app code works.
    await passwordStep(page);
    await page.click('a:has-text("Use a backup code")');
    await expect(page.getByLabel("Backup code")).toBeVisible();
    await page.fill("#code", codes[0]);
    await page.click('button:has-text("Verify identity")');
    await expect(page.getByText("not valid or was already used")).toBeVisible();
    await page.click('a:has-text("Use my authenticator app")');
    await page.waitForURL(/method=app/);
    await expect(page.getByLabel("Code from your authenticator app")).toBeVisible();
    await submitCode(page, totpCode(key, Date.now() + 30_000));

    // Email code as a fallback (shown on screen while email is in demo mode).
    await passwordStep(page);
    await page.click('button:has-text("Email me a code instead")');
    await page.waitForURL(/method=email/);
    const demo = (await page.locator("main").innerText()).match(/code is (\d{6})/)?.[1];
    expect(demo).toBeTruthy();
    await submitCode(page, demo!);

    // Turning the app off needs the password.
    await page.goto("/account#security");
    await page.click('summary:has-text("Turn off")');
    await page.fill("#pw-disable", "wrong-password-1");
    await page.click('button:has-text("Turn off authenticator")');
    await expect(page.getByText("Your password is incorrect.")).toBeVisible();
    await page.fill("#pw-disable", PASSWORD);
    await page.click('button:has-text("Turn off authenticator")');
    await page.waitForURL(/saved=mfa/);
    expect(errors).toEqual([]);
  } finally {
    const sql = db();
    await sql`update users set totp_secret = null, totp_pending_secret = null, totp_enabled_at = null, totp_last_step = 0, mfa_enabled = false where email = ${EMAIL}`;
    await sql`delete from backup_codes where user_id = (select id from users where email = ${EMAIL})`;
    await sql.end();
  }
});

test("password reset and sign out of other devices", async ({ page, browser }) => {
  const sql = db();
  await sql`delete from auth_tokens where kind = 'reset' and user_id = (select id from users where email = 'hr@cedar.edu.pk')`;
  await sql.end();
  await page.goto("/forgot-password");
  await page.fill("#email", "hr@cedar.edu.pk");
  await page.click("button[type=submit]");
  const link = await page.locator('a[href^="/reset-password?token="]').getAttribute("href");
  expect(link).toBeTruthy();
  // A second request within a minute does not issue another link.
  await page.goto("/forgot-password");
  await page.fill("#email", "hr@cedar.edu.pk");
  await page.click("button[type=submit]");
  await expect(page.getByText("reset link is on its way")).toBeVisible();
  await expect(page.locator('a[href^="/reset-password?token="]')).toHaveCount(0);

  const other = await browser.newContext();
  const p2 = await other.newPage();
  await signIn(p2, "teacher@cedar.edu.pk");
  await signIn(page, "teacher@cedar.edu.pk");
  await page.goto("/account#security");
  await page.click('button:has-text("Sign out all other devices")');
  await page.waitForURL(/saved=others/);
  await p2.goto("/teacher");
  await expect(p2).toHaveURL(/\/(login|session-expired)/);
  await other.close();
});
