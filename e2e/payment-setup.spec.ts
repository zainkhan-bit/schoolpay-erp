/** Each school sets up its own payment methods: drafts, checks, preview, order, permissions and what families then see. */
import { expect, test, type Page } from "@playwright/test";
import { onlineSchool, signInAs, sim, SIMULATOR, type OnlineSchool } from "./online-school";
import { db } from "./test-school";

test.skip(!SIMULATOR, "Needs the payment simulator (npm run payments:simulator)");
test.describe.configure({ mode: "serial" });
let a: OnlineSchool, b: OnlineSchool;
test.beforeAll(async () => { a = await onlineSchool("setup-a", { connected: false }); b = await onlineSchool("setup-b", { connected: false }); });

const HOME = "/accountant/gateways";
const rows = (s: OnlineSchool) => db<{ id: number; provider: string; kind: string; state: string; check_state: string; priority: number; secrets: string | null; details: Record<string, unknown> }[]>`select * from payment_accounts where school_id = ${s.id} order by id`;
const enabled = async (s: OnlineSchool) => (await rows(s)).filter((r) => r.state === "enabled").sort((x, y) => x.priority - y.priority).map((r) => `${r.provider} ${r.kind}`);
/** Method names on the payment page, in order. */
async function offered(page: Page, s: OnlineSchool) {
  const inv = await s.invoice(1000), context = await page.context().browser()!.newContext(), family = await context.newPage();
  await signInAs(family, s.parent);
  await family.goto(`/parent/fees/pay/${inv.no}`);
  await expect(family.locator("#total")).toBeVisible();
  const names = await family.locator('label:has(input[name="gateway"])').allInnerTexts(), first = await family.locator('input[name="gateway"]:checked').count(), text = await family.locator("main").innerText();
  await context.close();
  return { names: names.map((n) => /(JazzCash|Easypaisa) (Wallet Transfer|Checkout)|Bank Transfer/.exec(n)![0]), first, text };
}
async function start(page: Page, name: string) {
  await page.goto(`${HOME}/new`);
  await page.locator("label", { hasText: name }).locator("input").check();
  await page.click('button:has-text("Continue")');
  await page.waitForURL(/step=details/);
  return Number(/gateways\/(\d+)/.exec(page.url())![1]);
}
const next = (page: Page) => page.click('button:has-text("Save and continue")');

test("without any method families see the school's own instructions, and staff without the permission can't add one", async ({ page }) => {
  await signInAs(page, a.admin);
  await page.goto(HOME);
  await page.fill("#paymentInstructions", "Pay at the accounts office, 8 AM to 2 PM.");
  await page.click('button:has-text("Save rules")');
  await expect(page.getByText("Online payment rules saved")).toBeVisible();
  const seen = await offered(page, a);
  expect(seen.names).toEqual([]);
  expect(seen.text).toContain("Pay at the accounts office, 8 AM to 2 PM.");
  expect((await offered(page, b)).text).not.toContain("8 AM to 2 PM");
  await page.context().clearCookies();
  await signInAs(page, a.accountant);
  await page.goto(HOME);
  await expect(page.getByText("Only a school administrator can change them")).toBeVisible();
  await expect(page.locator('a:has-text("Add payment method")')).toHaveCount(0);
  await page.goto(`${HOME}/new`);
  await expect(page.locator('input[name="method"]')).toHaveCount(0);
});

test("a bank account is saved as a draft, corrected, reviewed, previewed and enabled", async ({ page }) => {
  await signInAs(page, a.admin);
  const id = await start(page, "Bank Transfer");
  await page.fill("#bank", "Meezan Bank");
  await page.click('button:has-text("finish later")');
  await expect(page.getByText("Draft saved")).toBeVisible();
  await expect(page.getByText("Setup required")).toBeVisible();
  expect((await offered(page, a)).names).toEqual([]);
  await page.click('a:has-text("Continue setup")');
  await expect(page.locator("#bank")).toHaveValue("Meezan Bank");
  await page.fill("#title", "Setup School A");
  await page.fill("#number", "PK36 SCBL 0000 0011 2345 6703");
  await page.fill("#instructions", "Transfer the exact amount and write the invoice number.");
  await next(page);
  await expect(page.getByText(/This IBAN is not valid/)).toBeVisible();
  // Steps can't be skipped by typing the address.
  await page.goto(`${HOME}/${id}?step=enable`);
  await expect(page.locator("#number")).toBeVisible();
  await page.fill("#number", "PK36 SCBL 0000 0011 2345 6702");
  await next(page);
  await expect(page.getByText("PK36SCBL0000001123456702")).toBeVisible();
  await page.click('button:has-text("Details are correct")');
  await expect(page.getByText("Tick the box to confirm")).toBeVisible();
  await page.check('input[name="reviewed"]');
  await page.click('button:has-text("Details are correct")');
  await expect(page.getByText("Example for invoice INV-000123")).toBeVisible();
  await page.click('a:has-text("Continue")');
  await page.click('button:has-text("Enable")');
  await expect(page.getByText("New payments can use it from now on")).toBeVisible();
  expect((await offered(page, a)).names).toEqual(["Bank Transfer"]);
  expect((await offered(page, b)).names).toEqual([]);
  const log = await db<{ action: string; user_id: number }[]>`select action, user_id from audit_log where school_id = ${a.id} and entity = 'payment_account' and entity_id = ${String(id)} order by id`;
  expect(log.map((l) => l.action.split(".")[1])).toEqual(["draft_created", "draft_saved", "draft_saved", "draft_saved", "details_reviewed", "enabled"]);
  expect(log.every((l) => l.user_id === a.admin.id)).toBe(true);
});

test("a merchant account is tested with the provider, its secrets stay on the server, and it becomes the default", async ({ page }) => {
  await signInAs(page, a.admin);
  const id = await start(page, "JazzCash Checkout"), n = a.id;
  await expect(page.locator("dd", { hasText: `/api/payments/ipn/jazzcash/${n}` })).toBeVisible();
  await next(page);
  for (const text of ["Enter the merchant ID", "Enter the password", "Enter the integrity salt", "Tick the channels"]) await expect(page.getByText(text)).toBeVisible();
  await page.fill("#merchant_id", `SIM${n}`);
  await page.fill("#password", "wrong-password");
  await page.fill("#salt", `sim-salt-${n}`);
  await page.check('input[value="MWALLET"]');
  await next(page);
  await page.click('button:has-text("Test connection")');
  await expect(page.getByText(/Connection test failed\. /)).toBeVisible();
  await expect(page.getByText("Connection error").first()).toBeVisible();
  expect((await rows(a)).find((r) => r.id === id)!.check_state).toBe("error");
  await page.click('a:has-text("Change details")');
  await expect(page.locator("#password")).toHaveValue("");
  await page.fill("#password", `sim-pass-${n}`);
  await next(page);
  await page.click('button:has-text("Test connection")');
  await expect(page.getByText("JazzCash accepted this account")).toBeVisible();
  await expect(page.getByText("Ready in sandbox")).toBeVisible();
  const pages = [await page.content()];
  await page.click('a:has-text("Continue to preview")');
  await expect(page.getByText("What families will see")).toBeVisible();
  pages.push(await page.content());
  await page.click('a:has-text("Continue")');
  await page.check('input[value="default"]');
  await page.click('button:has-text("Enable")');
  await expect(page.getByText("New payments can use it from now on")).toBeVisible();
  pages.push(await page.content());
  await page.goto(`${HOME}/${id}`);
  pages.push(await page.content());
  const logged = JSON.stringify(await db`select details from audit_log where school_id = ${n}`), saved = JSON.stringify(await rows(a));
  for (const secret of [`sim-pass-${n}`, `sim-salt-${n}`, "wrong-password"]) {
    for (const html of pages) expect(html).not.toContain(secret);
    expect(logged).not.toContain(secret);
    expect(saved).not.toContain(secret);
  }
  const seen = await offered(page, a);
  expect(seen).toMatchObject({ names: ["JazzCash Checkout", "Bank Transfer"], first: 1 });
  expect(seen.text).not.toContain(`SIM${n}`);
});

test("backups are reordered, a silent or disabled default gives way, and only this school changes", async ({ page }) => {
  await a.account("wallet", "Easypaisa");
  await b.account("bank", "Bank");
  await signInAs(page, a.admin);
  await page.goto(HOME);
  await page.click('button[aria-label="Move Easypaisa Wallet Transfer up"]');
  await expect(page.getByText("Order saved")).toBeVisible();
  expect((await offered(page, a)).names).toEqual(["JazzCash Checkout", "Easypaisa Wallet Transfer", "Bank Transfer"]);
  expect((await offered(page, b)).names).toEqual(["Bank Transfer"]);
  // The provider stops answering: families see the backups first, and can still pick it.
  await db`update payment_accounts set trouble_until = now() + interval '5 minutes' where school_id = ${a.id} and kind = 'checkout'`;
  const quiet = await offered(page, a);
  expect(quiet.names).toEqual(["Easypaisa Wallet Transfer", "Bank Transfer", "JazzCash Checkout"]);
  expect(quiet.text).toContain("Not answering right now");
  // A passed test clears it. A failed test takes the method away from families.
  const [jazz] = (await rows(a)).filter((r) => r.kind === "checkout");
  await page.goto(`${HOME}/${jazz.id}`);
  await page.click('button:has-text("Test connection")');
  await expect(page.getByText("JazzCash accepted this account")).toBeVisible();
  expect((await offered(page, a)).names[0]).toBe("JazzCash Checkout");
  await sim("down", { merchant: a.merchant, on: true });
  await page.click('button:has-text("Test connection")');
  await expect(page.getByText(/Connection test failed\. /)).toBeVisible();
  await sim("down", { merchant: a.merchant, on: false });
  expect((await offered(page, a)).names).toEqual(["Easypaisa Wallet Transfer", "Bank Transfer"]);
  await page.click('button:has-text("Test connection")');
  await expect(page.getByText("JazzCash accepted this account")).toBeVisible();
  await page.click('main button:has-text("Disable")');
  await page.getByRole("alertdialog").getByRole("button", { name: "Disable", exact: true }).click();
  await expect(page.getByText("Payments already started are still followed")).toBeVisible();
  expect(await enabled(a)).toEqual(["Easypaisa wallet", "Bank bank"]);
  expect(await enabled(b)).toEqual(["Bank bank"]);
  // Enabled again as the default.
  await page.goto(`${HOME}/${jazz.id}`);
  await page.check('input[value="default"]');
  await page.click('button:has-text("Enable")');
  expect((await offered(page, a)).names[0]).toBe("JazzCash Checkout");
});

test("a school can't open or change another school's account", async ({ page }) => {
  const [theirs] = await rows(b);
  await signInAs(page, a.admin);
  await page.goto(`${HOME}/${theirs.id}`);
  await expect(page.getByText(/0042-/)).toHaveCount(0);
  await expect(page.locator('button:has-text("Disable")')).toHaveCount(0);
});

test("live payments can't be activated from a server that isn't live", async ({ page }) => {
  await signInAs(page, b.admin);
  const id = await start(page, "Easypaisa Checkout");
  await page.selectOption("#environment", "live");
  await page.click('button:has-text("finish later")');
  await expect(page.getByText("Draft saved")).toBeVisible();
  await db`update payment_accounts set merchant_id = '12345', details = '{"account":"123456","saved":["username","password"]}', check_state = 'ok' where id = ${id}`;
  await page.goto(`${HOME}/${id}?step=enable`);
  await expect(page.getByText("Live payments are turned off on this site")).toBeVisible();
  await expect(page.locator('button:has-text("Activate live payments")')).toHaveCount(0);
  await page.click('button:has-text("Delete draft")');
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Draft deleted")).toBeVisible();
  expect((await rows(b)).some((r) => r.id === id)).toBe(false);
});
