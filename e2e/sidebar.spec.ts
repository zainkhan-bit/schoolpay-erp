import { expect, test } from "@playwright/test";
import { signIn, trackErrors } from "./helpers";

test("desktop sidebar reflows the dashboard and remembers its collapsed state", async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page, "admin@cedar.edu.pk");

  const sidebar = page.locator("[data-sidebar-panel]");
  const main = page.locator("#main");
  const overview = page.getByRole("link", { name: "Overview", exact: true });

  await expect(sidebar).toHaveCSS("width", "260px");
  await expect.poll(async () => (await main.boundingBox())?.x).toBe(260);
  await expect(overview).toHaveAttribute("aria-current", "page");

  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(sidebar).toHaveCSS("width", "72px");
  await expect.poll(async () => (await main.boundingBox())?.x).toBe(72);
  await expect(overview).toHaveAttribute("aria-current", "page");
  await expect(overview).toHaveAttribute("title", "Overview");
  await expect(overview.locator(".sidebar-label")).toHaveCSS("max-width", "0px");
  const iconPosition = await overview.evaluate((link) => {
    const icon = link.querySelector("svg")!.getBoundingClientRect();
    const bounds = link.getBoundingClientRect();
    return Math.abs(icon.left + icon.width / 2 - (bounds.left + bounds.width / 2));
  });
  expect(iconPosition).toBeLessThan(1);
  await page.reload();
  await expect(sidebar).toHaveCSS("width", "72px");

  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(sidebar).toHaveCSS("width", "260px");
  await expect.poll(async () => (await main.boundingBox())?.x).toBe(260);

  for (const width of [1920, 1440, 1366, 1024]) {
    await page.setViewportSize({ width, height: width === 1920 ? 1080 : width === 1024 ? 768 : 900 });
    const layout = await page.evaluate(() => {
      const main = document.querySelector<HTMLElement>("#main")!;
      const heading = document.querySelector<HTMLElement>("#main h1")!;
      const mainRect = main.getBoundingClientRect();
      const headingRect = heading.getBoundingClientRect();
      return {
        mainX: mainRect.x,
        mainRight: mainRect.right,
        headingX: headingRect.x,
        headingRight: headingRect.right,
        viewportWidth: document.documentElement.clientWidth,
        pageWidth: document.documentElement.scrollWidth,
      };
    });
    expect(layout.mainX).toBe(260);
    expect(layout.headingX).toBeGreaterThanOrEqual(layout.mainX);
    expect(layout.headingRight).toBeLessThanOrEqual(layout.mainRight);
    expect(layout.pageWidth).toBeLessThanOrEqual(layout.viewportWidth);
  }
  expect(errors).toEqual([]);
});

test("tablet uses a compact rail with an overlay drawer", async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 768, height: 1024 });
  await signIn(page, "admin@cedar.edu.pk");

  const sidebar = page.locator("[data-sidebar-panel]");
  const main = page.locator("#main");
  await expect(sidebar).toHaveCSS("width", "72px");
  await expect.poll(async () => (await main.boundingBox())?.x).toBe(72);

  await page.getByRole("button", { name: "Expand navigation" }).click();
  await expect(sidebar).toHaveCSS("width", "260px");
  await expect(sidebar).toHaveAttribute("data-drawer-open", "true");
  await expect.poll(async () => (await main.boundingBox())?.x).toBe(72);
  await page.getByRole("button", { name: "Close navigation" }).click();
  await expect(sidebar).toHaveAttribute("data-drawer-open", "false");
  await page.getByRole("button", { name: "Expand navigation" }).click();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(sidebar).toHaveAttribute("data-drawer-open", "false");
  await expect(sidebar).toHaveCSS("width", "260px");
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeFocused();
  expect(errors).toEqual([]);
});

test("mobile drawer supports backdrop, Escape, scrolling lock, and navigation", async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "admin@cedar.edu.pk");

  const sidebar = page.locator("[data-sidebar-panel]");
  const openButton = page.getByRole("button", { name: "Open navigation" });
  await expect(openButton).toBeVisible();
  await expect(sidebar).toHaveAttribute("data-drawer-open", "false");
  await expect(page.locator("#main")).toHaveCSS("width", "390px");

  await openButton.click();
  await expect(sidebar).toHaveAttribute("data-drawer-open", "true");
  const closeButton = page.getByRole("button", { name: "Close navigation" });
  await expect(closeButton).toBeVisible();
  await expect(closeButton).toBeFocused();
  await expect(page.locator("body")).toHaveCSS("overflow", "hidden");
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("link", { name: "School Pay home" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("link", { name: "Sign out" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "School Pay home" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sidebar).toHaveAttribute("data-drawer-open", "false");
  await expect(openButton).toBeFocused();
  await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");

  await openButton.click();
  await page.locator("[data-sidebar-backdrop]").click({ position: { x: 350, y: 400 } });
  await expect(sidebar).toHaveAttribute("data-drawer-open", "false");

  await openButton.click();
  await page.getByRole("link", { name: "Students", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/students$/);
  await expect(sidebar).toHaveAttribute("data-drawer-open", "false");
  await openButton.click();
  await expect(page.getByRole("link", { name: "Students", exact: true })).toHaveAttribute("aria-current", "page");

  for (const [width, height] of [[768, 1024], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    const dimensions = await page.evaluate(() => ({
      viewportWidth: document.documentElement.clientWidth,
      pageWidth: document.documentElement.scrollWidth,
    }));
    expect(dimensions.pageWidth).toBeLessThanOrEqual(dimensions.viewportWidth);
  }
  expect(errors).toEqual([]);
});
