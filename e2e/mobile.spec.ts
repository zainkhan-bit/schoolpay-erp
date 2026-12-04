import { expect, test } from "@playwright/test";
import { EXTRA, signIn } from "./helpers";

/** Phone width (390px): no page in any workspace may scroll sideways; wide tables scroll inside their own box. */
const overflow = () => document.documentElement.scrollWidth - window.innerWidth;

for (const [email, extra] of Object.entries(EXTRA)) {
  test(`${email}: pages fit a phone screen`, async ({ page }) => {
    test.setTimeout(300_000);
    await signIn(page, email);
    const nav = await page.locator("aside a[href^='/']").evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href")!))]);
    await page.setViewportSize({ width: 390, height: 844 });
    const wide: string[] = [];
    for (const p of [...nav, ...extra]) {
      await page.goto(p);
      await page.waitForLoadState("networkidle");
      const px = await page.evaluate(overflow);
      if (px > 1) wide.push(`${p} (+${px}px)`);
    }
    expect(wide).toEqual([]);
  });
}

test("public pages fit a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const wide: string[] = [];
  for (const p of ["/", "/features", "/pricing", "/about", "/help", "/contact", "/apply", "/faq", "/login", "/find-school", "/register"]) {
    await page.goto(p);
    const px = await page.evaluate(overflow);
    if (px > 1) wide.push(`${p} (+${px}px)`);
  }
  expect(wide).toEqual([]);
});
