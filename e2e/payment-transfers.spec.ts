/** Bank and wallet transfers checked by staff, Easypaisa's own checkout, and account changes while a payment is open. */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { choose, onlineSchool, openHostedPage, signInAs, sim, SIMULATOR, type OnlineSchool } from "./online-school";
import { db } from "./test-school";

test.skip(!SIMULATOR, "Needs the payment simulator (npm run payments:simulator)");
test.describe.configure({ mode: "serial" });
let a: OnlineSchool, b: OnlineSchool, bankId: number, walletId: number;
test.beforeAll(async () => {
  a = await onlineSchool("move-a"); b = await onlineSchool("move-b", { connected: false });
  bankId = await a.account("bank", "Bank");
  walletId = await a.account("wallet", "JazzCash");
  await a.account("checkout", "Easypaisa");
  await b.account("bank", "Bank");
});

const QUEUE = "/accountant/reconciliation?view=transfers";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const attempt = async (invoiceId: number) => (await db<{ id: string; status: string; mode: string; account_id: number; transfer_ref: string | null; provider_message: string; reference: string; set_aside_at: string | null; verified_by: number | null }[]>`select * from payment_intents where invoice_id = ${invoiceId} order by created_at desc limit 1`)[0];

/** A signed-in page of its own, so a test can switch between family and staff. */
async function as(browser: Browser, who: { email: string }) {
  const page = await (await browser.newContext()).newPage();
  await signInAs(page, who);
  return page;
}
async function chooseTransfer(page: Page, invoiceNo: string, method: string, amount?: number) {
  await page.goto(`/parent/fees/pay/${invoiceNo}`);
  if (amount) await page.fill("#amount", String(amount));
  await choose(page, method);
  await page.click('button:has-text("Continue to payment")');
  await page.waitForURL(/\/transfer\?intent=/);
}
async function submit(page: Page, reference: string, proof?: { name: string; mimeType: string; buffer: Buffer }) {
  await page.fill("#reference", reference);
  if (proof) await page.setInputFiles("#proof", proof);
  await page.click('button:has-text("I have sent the money")');
}
const item = (page: Page, reference: string) => page.locator("li[data-transfer]", { hasText: reference });
async function confirm(page: Page, reference: string, amount?: number) {
  await page.goto(`${QUEUE}&q=${encodeURIComponent(reference)}`);
  if (amount) await item(page, reference).locator('input[name="amount"]').fill(String(amount));
  await item(page, reference).locator('input[name="checked"]').check();
  await item(page, reference).locator('button:has-text("Confirm and issue receipt")').click();
}

test("a bank transfer is submitted with proof, waits for an accountant, and posts once", async ({ browser }) => {
  const inv = await a.invoice(4500), before = await a.ledger(), family = await as(browser, a.parent);
  await chooseTransfer(family, inv.no, "Bank Transfer");
  await expect(family.getByText(`0042-${a.id}`)).toBeVisible();
  await expect(family.getByText("PKR 4,500", { exact: true })).toBeVisible();
  await expect(family.getByText(inv.no).first()).toBeVisible();
  await submit(family, "FT-1001", { name: "slip.png", mimeType: "image/png", buffer: Buffer.from("<script>alert(1)</script>") });
  await expect(family.getByText("The proof must be a PDF, JPG or PNG")).toBeVisible();
  await submit(family, "FT-1001", { name: "slip.png", mimeType: "image/png", buffer: PNG });
  await expect(family.getByRole("heading", { name: "Transfer awaiting verification" })).toBeVisible();
  expect(await a.state(inv.id)).toMatchObject({ status: "unpaid", paid: 0, payments: [] });
  // Neither a second checkout nor a reload starts another one.
  await family.goto(`/parent/fees/pay/${inv.no}`);
  await expect(family.getByText(/awaiting verification by the accounts office/)).toBeVisible();
  await expect(family.locator('button:has-text("Continue to payment")')).toHaveCount(0);

  const other = await as(browser, b.accountant), sent = await attempt(inv.id);
  await other.goto(QUEUE);
  await expect(other.getByText("No transfers are waiting.")).toBeVisible();
  expect((await other.request.get(`/accountant/reconciliation/proof/${sent.id}`)).status()).toBe(404);
  const desk = await as(browser, a.accountant), twin = await desk.context().newPage();
  await desk.goto(QUEUE);
  await expect(item(desk, "FT-1001")).toContainText("Test Bank");
  await expect(item(desk, "FT-1001")).toContainText("PKR 4,500 left to pay");
  // The proof opens once the malware scan has found it clean.
  await expect.poll(async () => (await desk.request.get(`/accountant/reconciliation/proof/${sent.id}`)).status()).toBe(200);
  const proof = await desk.request.get(`/accountant/reconciliation/proof/${sent.id}`);
  expect([proof.status(), proof.headers()["content-disposition"].startsWith("attachment"), (await proof.body()).equals(PNG)]).toEqual([200, true, true]);
  // Two tabs confirm at the same moment.
  for (const p of [desk, twin]) { await p.goto(QUEUE); await item(p, "FT-1001").locator('input[name="checked"]').check(); }
  await Promise.all([desk, twin].map((p) => item(p, "FT-1001").locator('button:has-text("Confirm and issue receipt")').click()));
  await expect.poll(async () => (await a.state(inv.id)).status).toBe("paid");
  await desk.waitForTimeout(1500);
  const s = await a.state(inv.id);
  expect(s.payments).toMatchObject([{ amount: 4500, status: "completed", reference: "FT-1001", online_key: sent.id }]);
  expect(await a.ledger() - before).toBe(4500);
  expect(await attempt(inv.id)).toMatchObject({ status: "succeeded", account_id: bankId, verified_by: a.accountant.id });
  await family.goto(`/parent/fees/pay/${inv.no}/pending?intent=${sent.id}`);
  await expect(family.getByRole("heading", { name: "Payment received" })).toBeVisible();
  await family.click('a:has-text("View receipt")');
  await expect(family.getByText(s.payments[0].receipt_no).first()).toBeVisible();
  // Reconciliation names the account that received it.
  await desk.goto("/accountant/reconciliation?q=FT-1001");
  await expect(desk.getByRole("region", { name: "Transactions" })).toContainText(`Test Bank · ••${String(a.id).slice(-4)}`);
  for (const p of [family, other, desk]) await p.context().close();
});

test("a wallet transfer is rejected with a reason the family can read, then sent again", async ({ browser }) => {
  const inv = await a.invoice(2000), family = await as(browser, a.parent), desk = await as(browser, a.accountant);
  await chooseTransfer(family, inv.no, "JazzCash Wallet Transfer");
  await expect(family.getByText("03001112223")).toBeVisible();
  await submit(family, "WAL 2001");
  await expect(family.getByRole("heading", { name: "Transfer awaiting verification" })).toBeVisible();
  await desk.goto(QUEUE);
  await item(desk, "WAL 2001").locator('input[name="reason"]').fill("No such transfer in the wallet record");
  await item(desk, "WAL 2001").locator('button:has-text("Reject")').click();
  await expect(desk.getByText("Transfer rejected")).toBeVisible();
  await family.reload();
  await expect(family.getByRole("heading", { name: "Transfer not confirmed" })).toBeVisible();
  await expect(family.getByText("No such transfer in the wallet record")).toBeVisible();
  expect(await a.state(inv.id)).toMatchObject({ status: "unpaid", payments: [], attempts: [{ status: "failed" }] });
  await chooseTransfer(family, inv.no, "JazzCash Wallet Transfer");
  await submit(family, "WAL-2002");
  await expect(family.getByRole("heading", { name: "Transfer awaiting verification" })).toBeVisible();
  await confirm(desk, "WAL-2002");
  await expect(desk.getByText(/Transfer confirmed\. Receipt RCPT-/)).toBeVisible();
  expect(await a.state(inv.id)).toMatchObject({ status: "paid", paid: 2000, payments: [{ reference: "WAL-2002" }] });
  const [log] = await db<{ user_id: number; details: { reason: string } }[]>`select user_id, details from audit_log where school_id = ${a.id} and action = 'payment.transfer_rejected'`;
  expect(log).toMatchObject({ user_id: a.accountant.id, details: { reason: "No such transfer in the wallet record" } });
  for (const p of [family, desk]) await p.context().close();
});

test("one reference can't pay twice, however it is typed", async ({ browser }) => {
  const one = await a.invoice(3000), two = await a.invoice(3000), family = await as(browser, a.parent), kid = await as(browser, a.student), desk = await as(browser, a.accountant);
  await chooseTransfer(family, one.no, "Bank Transfer");
  await submit(family, "ft1001");
  await expect(family.getByText("You have already sent this reference")).toBeVisible();
  await submit(family, "FT-3001");
  await expect(family.getByRole("heading", { name: "Transfer awaiting verification" })).toBeVisible();
  await kid.goto(`/student/fees/pay/${two.no}`);
  await choose(kid, "Bank Transfer");
  await kid.click('button:has-text("Continue to payment")');
  await submit(kid, "FT 3001");
  await expect(kid.getByRole("heading", { name: "Transfer awaiting verification" })).toBeVisible();
  await desk.goto(QUEUE);
  await expect(desk.getByText(/The same reference was also submitted/)).toHaveCount(2);
  await confirm(desk, "FT-3001");
  await expect(desk.getByText("Transfer confirmed")).toBeVisible();
  await confirm(desk, "FT 3001");
  await expect(desk.getByText("This reference has already been posted")).toBeVisible();
  expect([(await a.state(one.id)).status, (await a.state(two.id)).status]).toEqual(["paid", "unpaid"]);
  // The same number at another school is that school's own business.
  const theirs = await b.invoice(3000), parent = await as(browser, b.parent), office = await as(browser, b.accountant);
  await chooseTransfer(parent, theirs.no, "Bank Transfer");
  await expect(parent.getByText(`0042-${b.id}`)).toBeVisible();
  await submit(parent, "FT-3001");
  await expect(parent.getByRole("heading", { name: "Transfer awaiting verification" })).toBeVisible();
  await confirm(office, "FT-3001");
  await expect(office.getByText("Transfer confirmed")).toBeVisible();
  for (const p of [family, kid, desk, parent, office]) await p.context().close();
});

test("an invoice paid another way meanwhile: the accountant sees it, and the extra money is held", async ({ browser }) => {
  const inv = await a.invoice(5000), family = await as(browser, a.parent), desk = await as(browser, a.accountant), before = await a.ledger();
  await chooseTransfer(family, inv.no, "Bank Transfer");
  await submit(family, "FT-4001");
  await expect(family.getByRole("heading", { name: "Transfer awaiting verification" })).toBeVisible();
  await desk.goto(QUEUE);
  await item(desk, "FT-4001").locator('input[name="checked"]').check();
  // Cash at the counter while the queue is open on the screen.
  await db`update invoices set paid = 3500, status = 'partial' where id = ${inv.id}`;
  await item(desk, "FT-4001").locator('button:has-text("Confirm and issue receipt")').click();
  await expect(desk.getByText("The invoice balance changed since you opened the page")).toBeVisible();
  expect((await a.state(inv.id)).payments).toHaveLength(0);
  await expect(item(desk, "FT-4001")).toContainText("Only PKR 1,500 is left on this invoice");
  await confirm(desk, "FT-4001");
  await expect(desk.getByText(/Transfer confirmed\. Receipt .* held under Exceptions/)).toBeVisible();
  expect(await a.state(inv.id)).toMatchObject({ status: "paid", paid: 5000, payments: [{ amount: 1500 }] });
  expect((await a.exceptions()).at(-1)).toMatchObject({ kind: "excess", amount: 3500, status: "open" });
  expect(await a.ledger() - before).toBe(5000);
  for (const p of [family, desk]) await p.context().close();
});

test("Easypaisa: approved on the phone, declined, and a start the provider refuses with a backup used instead", async ({ browser }) => {
  const family = await as(browser, a.parent), desk = await as(browser, a.accountant);
  const pay = async (no: string) => {
    await family.goto(`/parent/fees/pay/${no}`);
    await choose(family, "Easypaisa Checkout");
    await family.fill("#mobile", "03451234567");
    await family.click('button:has-text("Continue to payment")');
    await family.waitForURL(/pending\?intent=/);
  };
  const check = async (reference: string, status: string) => {
    await sim("wallet", { reference, status });
    await db`update payment_intents set checked_at = null where reference = ${reference}`;
    await family.click('button:has-text("Check payment status")');
  };
  const good = await a.invoice(1500);
  await pay(good.no);
  await expect(family.getByRole("heading", { name: "Payment verification pending" })).toBeVisible();
  await check((await attempt(good.id)).reference, "PAID");
  await expect(family.getByRole("heading", { name: "Payment received" })).toBeVisible();
  expect(await a.state(good.id)).toMatchObject({ status: "paid", payments: [{ amount: 1500 }] });
  const declined = await a.invoice(1600);
  await pay(declined.no);
  await check((await attempt(declined.id)).reference, "FAILED");
  await expect(family.getByRole("heading", { name: "Payment failed" })).toBeVisible();
  // The provider refuses to start: the family sees it, picks the bank account, and the first attempt stays visible to staff.
  const inv = await a.invoice(1700);
  await sim("wallet", { store: a.merchant, refuse: true });
  await pay(inv.no);
  await sim("wallet", { store: a.merchant, refuse: false });
  await expect(family.getByText("Easypaisa could not start this payment just now")).toBeVisible();
  await expect(family.getByText(/Also available: .*Bank Transfer/)).toBeVisible();
  await family.click('button:has-text("Pay another way")');
  await expect(family.getByText("Your earlier payment is still being checked")).toBeVisible();
  await chooseTransfer(family, inv.no, "Bank Transfer");
  await submit(family, "FT-5001");
  await expect(family.getByRole("heading", { name: "Transfer awaiting verification" })).toBeVisible();
  await confirm(desk, "FT-5001");
  await expect(desk.getByText("Transfer confirmed")).toBeVisible();
  expect(await a.state(inv.id)).toMatchObject({ status: "paid", paid: 1700, payments: [{ amount: 1700, reference: "FT-5001" }] });
  expect((await a.state(inv.id)).attempts).toHaveLength(2);
  await desk.goto(`/accountant/reconciliation?view=attempts&invoice=${inv.no}`);
  await expect(desk.getByText("The payer chose another method")).toBeVisible();
  for (const p of [family, desk]) await p.context().close();
});

test("a payment that was open when its account was replaced or disabled is still confirmed, once", async ({ browser }) => {
  const inv = await a.invoice(6100), second = await a.invoice(6200), family = await as(browser, a.parent), admin = await as(browser, a.admin);
  const reference = await openHostedPage(family, inv.no);
  // The administrator moves the school to a new merchant account.
  const moved = String(a.id + 5000);
  await admin.goto(`/accountant/gateways/${a.checkoutId}`);
  await admin.click('button:has-text("Edit")');
  await admin.waitForURL(/step=details/);
  await admin.fill("#merchant_id", `SIM${moved}`);
  await admin.fill("#password", `sim-pass-${moved}`);
  await admin.fill("#salt", `sim-salt-${moved}`);
  await admin.click('button:has-text("Save and continue")');
  await admin.click('button:has-text("Test connection")');
  await expect(admin.getByText("JazzCash accepted this account")).toBeVisible();
  // Until it is enabled, the old account is the one in use.
  expect((await db`select state from payment_accounts where id = ${a.checkoutId}`)[0].state).toBe("enabled");
  await admin.click('a:has-text("Continue to preview")');
  await admin.getByRole("link", { name: "Continue", exact: true }).click();
  await admin.click('button:has-text("Enable")');
  await expect(admin.getByText("New payments can use it from now on")).toBeVisible();
  const list = await db<{ id: number; state: string; priority: number }[]>`select id, state, priority from payment_accounts where school_id = ${a.id} and provider = 'JazzCash' and kind = 'checkout' order by id`;
  expect(list).toMatchObject([{ id: a.checkoutId, state: "archived" }, { state: "enabled", priority: 1 }]);
  await sim("order", { reference, outcome: "paid" });
  for (let i = 0; i < 3; i++) expect((await sim<{ status: number }>("notify", { reference })).status).toBe(200);
  expect(await a.state(inv.id)).toMatchObject({ status: "paid", paid: 6100, attempts: [{ status: "succeeded" }] });
  expect((await a.state(inv.id)).payments).toHaveLength(1);
  // A new payment goes to the new account. Disabling that one leaves this payment able to finish.
  const later = await openHostedPage(family, second.no);
  expect((await db`select merchant_id, account_id from payment_intents where reference = ${later}`)[0]).toMatchObject({ merchant_id: `SIM${moved}`, account_id: list[1].id });
  await db`update payment_accounts set state = 'disabled' where id = ${list[1].id}`;
  await sim("order", { reference: later, outcome: "paid" });
  await sim("notify", { reference: later });
  expect(await a.state(second.id)).toMatchObject({ status: "paid", payments: [{ amount: 6200 }] });
  await family.goto(`/parent/fees/pay/${(await a.invoice(100)).no}`);
  await expect(family.locator('label:has(input[name="gateway"])').filter({ hasText: "JazzCash Checkout" })).toHaveCount(0);
  await expect(family.locator('label:has(input[name="gateway"])').first()).toContainText("Bank Transfer");
  for (const p of [family, admin]) await p.context().close();
});

test("a transfer to an account the school has since disabled can still be reported, with a warning not to pay into it", async ({ browser }) => {
  const inv = await a.invoice(900), family = await as(browser, a.parent), desk = await as(browser, a.accountant);
  await chooseTransfer(family, inv.no, "JazzCash Wallet Transfer");
  await db`update payment_accounts set state = 'disabled' where id = ${walletId}`;
  await family.reload();
  await expect(family.getByText("The school no longer uses this account")).toBeVisible();
  await submit(family, "WAL-7001");
  await expect.poll(async () => (await attempt(inv.id)).transfer_ref).toBe("WAL-7001"); // saved before the accountant looks
  await confirm(desk, "WAL-7001", 900);
  await expect(desk.getByText("Transfer confirmed")).toBeVisible();
  expect(await attempt(inv.id)).toMatchObject({ status: "succeeded", account_id: walletId });
  // A choice made on an old screen is refused on the server.
  const other = await a.invoice(950);
  await db`update payment_accounts set state = 'enabled' where id = ${walletId}`;
  await family.goto(`/parent/fees/pay/${other.no}`);
  await choose(family, "JazzCash Wallet Transfer");
  await db`update payment_accounts set state = 'disabled' where id = ${walletId}`;
  await family.click('button:has-text("Continue to payment")');
  await expect(family.getByText("That payment method is no longer available")).toBeVisible();
  expect((await a.state(other.id)).attempts).toHaveLength(0);
  for (const p of [family, desk]) await p.context().close();
});

test("staff without the collection permission can't confirm, and a refund of a transfer is made by hand", async ({ browser }) => {
  const inv = await a.invoice(1200), family = await as(browser, a.parent), desk = await as(browser, a.accountant);
  await chooseTransfer(family, inv.no, "Bank Transfer");
  await submit(family, "FT-8001");
  await expect(family.getByRole("heading", { name: "Transfer awaiting verification" })).toBeVisible();
  await db`insert into role_permissions (school_id, role, permission, allowed) values (${a.id}, 'accountant', 'fees.collect', false) on conflict (school_id, role, permission) do update set allowed = false`;
  await desk.goto(QUEUE);
  await expect(item(desk, "FT-8001").getByText("You need the fee collection permission")).toBeVisible();
  await db`update role_permissions set allowed = true where school_id = ${a.id} and role = 'accountant' and permission = 'fees.collect'`;
  await confirm(desk, "FT-8001");
  await expect(desk.getByText("Transfer confirmed")).toBeVisible();
  const [p] = (await a.state(inv.id)).payments, start = await a.ledger(), admin = await as(browser, a.admin);
  await admin.goto("/accountant/refunds");
  await admin.fill("#receipt", p.receipt_no);
  await admin.fill("#amount", "1200");
  await admin.fill("#reason", "Student left the school");
  await admin.click('button:has-text("Request refund")');
  await expect(admin.getByText("Refund requested")).toBeVisible();
  await admin.click('button:has-text("Approve")');
  await admin.fill('input[name="reference"]', "BANK-REF-1");
  expect(await a.ledger()).toBe(start);
  await admin.click('button:has-text("Record as refunded")');
  await expect.poll(async () => await a.ledger() - start).toBe(-1200);
  expect((await a.state(inv.id)).status).toBe("unpaid");
  for (const page of [family, desk, admin]) await page.context().close();
});
