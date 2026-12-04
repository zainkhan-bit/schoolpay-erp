import { expect, type Page } from "@playwright/test";

export const PASSWORD = "SchoolPay#2026";

/** Sign in as a demo user; completes the demo MFA step when the account requires it. */
export async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto("/login");
  await page.fill("#email", email);
  await page.fill("#password", password);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login")), page.click("button[type=submit]")]);
  if (page.url().includes("/verify")) {
    const code = (await page.locator("main").innerText()).match(/code is (\d{6})/)?.[1];
    expect(code).toBeTruthy();
    await page.fill("#code", code!);
    await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/verify")), page.click('button:has-text("Verify identity")')]);
  }
  await page.waitForLoadState("networkidle");
}

/** Collect uncaught page errors so each test can assert there were none. */
export function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("response", (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`); });
  return errors;
}
