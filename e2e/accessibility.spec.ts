import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { EXTRA, signIn } from "./helpers";

/** WCAG 2 A/AA scan (axe-core) of every sidebar page for every role and the public site. Serious and critical issues fail the test. */
const scan = async (page: import("@playwright/test").Page) => {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes[0]?.target.join(" ")}`);
};

for (const email of Object.keys(EXTRA)) {
  test(`${email}: workspace pages pass an accessibility scan`, async ({ page }) => {
    test.setTimeout(400_000);
    await signIn(page, email);
    const nav = await page.locator("aside a[href^='/']").evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href")!))]);
    const found: string[] = [];
    for (const p of nav) {
      await page.goto(p);
      await page.waitForLoadState("networkidle");
      for (const v of await scan(page)) found.push(`${p} ${v}`);
    }
    expect(found).toEqual([]);
  });
}

test("public pages pass an accessibility scan", async ({ page }) => {
  const found: string[] = [];
  for (const p of ["/", "/features", "/pricing", "/about", "/help", "/contact", "/apply", "/faq", "/login", "/find-school"]) {
    await page.goto(p);
    for (const v of await scan(page)) found.push(`${p} ${v}`);
  }
  expect(found).toEqual([]);
});
