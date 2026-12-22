import { expect, test } from "@playwright/test";
import { signIn, trackErrors } from "./helpers";

test("command palette and keyboard shortcuts jump between pages", async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page, "admin@cedar.edu.pk");
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette).toBeVisible();
  await palette.getByRole("combobox").fill("admis");
  await expect(palette.getByRole("option").first()).toContainText("Admissions");
  await Promise.all([page.waitForURL(/\/admin\/admissions/), page.keyboard.press("Enter")]);
  await expect(palette).toBeHidden();

  // search records from the palette
  await page.keyboard.press("Control+k");
  await palette.getByRole("combobox").fill("zzqx");
  await expect(palette.getByRole("option", { name: /Search records for/ })).toBeVisible();
  await page.keyboard.press("Escape");

  // "?" lists the shortcuts, "g i" opens Messages
  await page.locator("h1").click();
  await page.keyboard.press("?");
  await expect(palette.getByText("Keyboard shortcuts", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("g");
  await Promise.all([page.waitForURL(/\/inbox/), page.keyboard.press("i")]);

  // the sidebar button opens it too
  await page.getByRole("button", { name: /Jump to/ }).click();
  await expect(palette).toBeVisible();
  expect(errors).toEqual([]);
});

test("student directory: debounced search, filter chips and bulk actions", async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page, "admin@cedar.edu.pk");
  await page.goto("/admin/students");
  const firstName = (await page.locator("tbody tr").first().locator("td").nth(2).locator("a").evaluate((a) => a.lastChild!.textContent!)).trim().split(" ")[0];
  await page.fill("#q", firstName);
  // no Filter click: the search applies by itself shortly after typing stops
  await page.waitForURL((u) => u.searchParams.get("q") === firstName);
  await expect(page.getByRole("link", { name: `Remove filter “${firstName}”` })).toBeVisible();
  await page.selectOption("#gender", "female");
  await page.waitForURL((u) => u.searchParams.get("gender") === "female");
  await expect(page.getByRole("link", { name: "Remove filter Girls" })).toBeVisible();
  await Promise.all([page.waitForURL((u) => !u.search.includes("q=")), page.getByRole("link", { name: "Clear all" }).click()]);

  // bulk: select two, export, then message their families
  const boxes = page.locator('tbody input[type=checkbox][name=ids]');
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  const bar = page.getByRole("region", { name: "Bulk actions" });
  await expect(bar).toContainText("2 selected");
  const [download] = await Promise.all([page.waitForEvent("download"), bar.getByRole("link", { name: "Export CSV" }).click()]);
  const csv = await (await download.createReadStream()).toArray();
  const text = Buffer.concat(csv).toString("utf8");
  expect(text).toContain("Admission no,Name");
  expect(text.trim().split(/\r?\n/)).toHaveLength(3);

  await page.getByLabel("Select every student on this page").check();
  await expect(bar).toContainText(`${await boxes.count()} selected`);
  await bar.getByRole("button", { name: "Clear" }).click();
  // a student of the demo family that has a parent account
  await page.fill("#q", "ADM-0241");
  await page.waitForURL((u) => u.searchParams.get("q") === "ADM-0241");
  await page.getByLabel("Select Ayesha Malik").check();
  await bar.getByRole("button", { name: "Message guardians" }).click();
  const dialog = page.getByRole("dialog", { name: "Message guardians" });
  await dialog.locator("#bulk-body").fill("Reminder: school photos are on Monday.");
  await dialog.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Sent to 1 family.", { exact: false })).toBeVisible();
  await bar.getByRole("button", { name: "Clear" }).click();
  await expect(bar).toBeHidden();
  expect(errors).toEqual([]);
});

test("forms: smart validation, autosave drafts and offline retry", async ({ page, context }) => {
  const errors = trackErrors(page);
  await signIn(page, "admin@cedar.edu.pk");
  await page.goto("/admin/students/new");

  await page.fill("#guardian_phone", "12");
  await page.locator("#guardian_email").focus();
  await expect(page.getByText("Enter a phone number like +92 300 1234567.")).toBeVisible();
  await expect(page.locator("#guardian_phone")).toHaveAttribute("aria-invalid", "true");
  await page.fill("#guardian_phone", "+92 300 1234567");
  await expect(page.getByText("Enter a phone number like +92 300 1234567.")).toBeHidden();

  // autosave: the draft comes back after a reload
  await page.fill("#full_name", "Draft Student Name");
  await expect(page.getByText("Draft saved on this device")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Restored your unsaved draft")).toBeVisible();
  await expect(page.locator("#full_name")).toHaveValue("Draft Student Name");

  // offline: the save is held with a retry banner, not lost
  await context.setOffline(true);
  await page.getByRole("button", { name: "Add student" }).click();
  await expect(page.getByText("Couldn’t save changes")).toBeVisible();
  await expect(page.locator("#full_name")).toHaveValue("Draft Student Name");
  await context.setOffline(false);
  await expect(page.getByText("Couldn’t save changes")).toBeHidden();

  await page.getByRole("button", { name: "Discard draft" }).click().catch(() => {});
  await page.evaluate(() => localStorage.clear());
  expect(errors).toEqual([]);
});

test("destructive actions ask first, and messages appear instantly", async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page, "admin@cedar.edu.pk");
  await page.goto("/admin/announcements");
  const rowsBefore = await page.locator("tbody tr").count();
  await page.getByRole("button", { name: "Delete" }).first().click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Delete this announcement?");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toBeHidden();
  await expect(page.locator("tbody tr")).toHaveCount(rowsBefore);

  await page.goto("/inbox");
  const convo = page.locator('a[href^="/inbox?with="]').first();
  if (await convo.count()) {
    await Promise.all([page.waitForURL(/with=/), convo.click()]);
    const text = `Optimistic reply ${Date.now()}`;
    await page.fill("#body", text);
    await page.keyboard.press("Control+Enter");
    await expect(page.locator("main ol")).toContainText(text);
    await page.waitForURL(/sent=1/);
    await expect(page.locator("main ol")).toContainText(text);
  }
  expect(errors).toEqual([]);
});
