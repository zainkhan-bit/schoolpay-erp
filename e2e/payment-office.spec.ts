/** The accounts office side of online payments: settings, exceptions, reconciliation, settlement, refunds and disputes. */
import { expect, test, type Page } from "@playwright/test";
import { onlineSchool, openHostedPage, signInAs, sim, SIMULATOR, type OnlineSchool } from "./online-school";
import { addDays, db, today } from "./test-school";

test.skip(!SIMULATOR, "Needs the JazzCash simulator (npm run payments:simulator)");
let a: OnlineSchool, b: OnlineSchool;
test.beforeAll(async () => { a = await onlineSchool("desk-a"); b = await onlineSchool("desk-b", { odd: false, connected: false }); });

/** Pays an invoice in its own browser and returns its reference. `set` changes what the provider reports. */
async function pay(page: Page, school: OnlineSchool, invoiceNo: string, opts: { amount?: number; method?: string; set?: Record<string, unknown> } = {}) {
  const context = await page.context().browser()!.newContext(), family = await context.newPage();
  await signInAs(family, school.parent);
  const reference = await openHostedPage(family, invoiceNo, opts);
  await sim("order", { reference, outcome: "paid", set: opts.set });
  await sim("notify", { reference });
  await context.close();
  return reference;
}
const refunds = (school: OnlineSchool) => db<{ id: number; amount: number; status: string; provider_status: string; provider_ref: string }[]>`select id, amount, status, provider_status, provider_ref from refunds where school_id = ${school.id} order by id`;
async function requestRefund(page: Page, receipt: string, amount: number) {
  await page.goto("/accountant/refunds");
  await page.fill("#receipt", receipt);
  await page.fill("#amount", String(amount));
  await page.fill("#reason", "Family asked for this money back");
  await page.click('button:has-text("Request refund")');
}
/** Resolves the exception for a reference with one of the offered actions. */
async function resolve(page: Page, reference: string, action: string, reason = "Checked with the family by phone") {
  await page.goto(`/accountant/reconciliation?view=exceptions&q=${reference}`);
  await page.selectOption(`select[aria-label="What to do with exception ${reference}"]`, action);
  await page.fill(`input[aria-label="Reason for ${reference}"]`, reason);
  await page.click('button:has-text("Resolve")');
}

test("only an administrator can set up the gateway; secrets are never shown and a broken account is reported", async ({ page }) => {
  await signInAs(page, b.accountant);
  await page.goto("/accountant/gateways");
  await expect(page.getByText("Only a school administrator can change them")).toBeVisible();
  await expect(page.locator('button:has-text("Test connection")')).toHaveCount(0);
  await page.context().clearCookies();
  await signInAs(page, b.admin);
  await page.goto("/accountant/gateways");
  await expect(page.getByText(`/api/payments/ipn/jazzcash/${b.id}`)).toBeVisible();
  await expect(page.getByText("JazzCash wallet")).toBeVisible();
  const html = await page.content();
  for (const secret of [`sim-pass-${b.id}`, `sim-salt-${b.id}`, b.merchant]) expect(html).not.toContain(secret);
  // Not offered to families until the connection test has passed.
  const inv = await b.invoice(1000);
  const family = await (await page.context().browser()!.newContext()).newPage();
  await signInAs(family, b.parent);
  await family.goto(`/parent/fees/pay/${inv.no}`);
  await expect(family.getByText("Online payment is not set up at this school yet")).toBeVisible();
  await sim("down", { merchant: b.merchant, on: true });
  await page.click('button:has-text("Test connection")');
  await expect(page.getByText(/Connection test failed/)).toBeVisible();
  await sim("down", { merchant: b.merchant, on: false });
  await page.click('button:has-text("Test connection")');
  await expect(page.getByText(/JazzCash accepted this school’s account/)).toBeVisible();
  await page.check('input[name="enabled"]');
  await page.click('button:has-text("Save configuration")');
  await expect(page.getByText("Families can now pay with this provider")).toBeVisible();
  await family.goto(`/parent/fees/pay/${inv.no}`);
  await expect(family.locator('button:has-text("Continue to payment")')).toBeVisible();
  await family.context().close();
  // A provider without credentials says what is missing.
  await page.goto("/accountant/gateways?provider=Easypaisa");
  await expect(page.getByText(`No Easypaisa credentials are stored on the server for this school (ID ${b.id})`)).toBeVisible();
});

test("excess money is held, then used for another invoice or left visible, with the ledger always right", async ({ page }) => {
  const first = await a.invoice(4000), second = await a.invoice(2500), start = await a.ledger();
  const context = await page.context().browser()!.newContext(), family = await context.newPage();
  await signInAs(family, a.parent);
  const reference = await openHostedPage(family, first.no);
  await db`update invoices set paid = 4000, status = 'paid' where id = ${first.id}`; // paid another way meanwhile
  await sim("order", { reference, outcome: "paid" });
  await sim("notify", { reference });
  await context.close();
  expect(await a.ledger() - start).toBe(4000);
  await signInAs(page, a.accountant);
  await resolve(page, reference, "apply");
  await expect(page.getByText(/Posted as RCPT-\d+\. PKR 1,500 is still held/)).toBeVisible();
  expect(await a.state(second.id)).toMatchObject({ status: "paid", paid: 2500, payments: [{ amount: 2500, status: "completed" }] });
  expect(await a.ledger() - start).toBe(4000);
  expect((await a.exceptions()).filter((e) => e.reference === reference)).toMatchObject([{ status: "resolved", reason: "Checked with the family by phone" }, { kind: "excess", amount: 1500, status: "open" }]);
  // The rest is refunded: requested by the accountant, approved by the administrator, sent to JazzCash.
  await resolve(page, reference, "refund");
  await expect(page.getByText(/A refund was requested/)).toBeVisible();
  await page.context().clearCookies();
  await signInAs(page, a.admin);
  await page.goto("/accountant/refunds");
  await page.click('button:has-text("Approve")');
  await expect(page.getByText("The provider confirmed the refund")).toBeVisible();
  expect(await a.ledger() - start).toBe(2500);
  expect((await a.exceptions()).filter((e) => e.reference === reference && e.status === "open")).toEqual([]);
});

test("an amount mismatch is posted or closed only with a reason, and only by its own school", async ({ page }) => {
  const inv = await a.invoice(8000), start = await a.ledger();
  const reference = await pay(page, a, inv.no, { set: { reportAmount: "500000" } });
  const [e] = (await a.exceptions()).filter((x) => x.reference === reference);
  expect(e).toMatchObject({ kind: "amount_mismatch", amount: 5000 });
  await signInAs(page, b.admin);
  await page.goto(`/accountant/reconciliation?view=exceptions&q=${reference}`);
  await expect(page.getByText("Nothing needs review.")).toBeVisible();
  await page.context().clearCookies();
  await signInAs(page, a.accountant);
  await page.goto(`/accountant/reconciliation?view=exceptions&q=${reference}`);
  await expect(page.getByText(/PKR 8,000 was asked for and PKR 5,000 was confirmed/)).toBeVisible();
  await resolve(page, reference, "post", "JazzCash portal shows 5,000 received");
  await expect(page.getByText(/Posted as RCPT-\d+/)).toBeVisible();
  expect(await a.state(inv.id)).toMatchObject({ status: "partial", paid: 5000, payments: [{ amount: 5000 }], attempts: [{ status: "succeeded" }] });
  expect(await a.ledger() - start).toBe(5000);
  const [log] = await db<{ details: { reason: string } }[]>`select details from audit_log where school_id = ${a.id} and action = 'payment.exception_post' and entity_id = ${String(e.id)}`;
  expect(log.details.reason).toBe("JazzCash portal shows 5,000 received");
  // Closing without posting frees the invoice again.
  const other = await a.invoice(700), ref2 = await pay(page, a, other.no, { set: { reportMerchant: "WRONG" } });
  await resolve(page, ref2, "close", "Not our money, reported to JazzCash");
  await expect(page.getByText("The exception was closed.")).toBeVisible();
  expect(await a.state(other.id)).toMatchObject({ status: "unpaid", payments: [], attempts: [{ status: "failed" }] });
});

test("partial and full refunds go through JazzCash once, inside the refundable amount, and keep the receipt", async ({ page }) => {
  const inv = await a.invoice(10000);
  await pay(page, a, inv.no);
  const [p] = (await a.state(inv.id)).payments, start = await a.ledger();
  await signInAs(page, a.accountant);
  await requestRefund(page, p.receipt_no, 10001);
  await expect(page.getByText(/more than what can still be refunded/)).toBeVisible();
  // The same request from two tabs at once: together they would refund more than was paid.
  const tab = await page.context().newPage();
  await Promise.all([requestRefund(page, p.receipt_no, 6000), requestRefund(tab, p.receipt_no, 6000)]);
  await expect.poll(async () => (await refunds(a)).filter((r) => r.amount === 6000).length).toBe(1);
  await tab.close();
  // Not by the person who asked for it.
  await page.goto("/accountant/refunds");
  await expect(page.getByText("Needs another approver")).toBeVisible();
  await page.context().clearCookies();
  await signInAs(page, a.second);
  await page.goto("/accountant/refunds");
  await page.click('button:has-text("Approve")');
  await expect(page.getByText("The provider confirmed the refund")).toBeVisible();
  expect(await a.state(inv.id)).toMatchObject({ status: "partial", paid: 4000, payments: [{ receipt_no: p.receipt_no, status: "completed" }] });
  expect(await a.ledger() - start).toBe(-6000);
  await requestRefund(page, p.receipt_no, 4000);
  await expect(page.getByText("Refund requested")).toBeVisible();
  await page.context().clearCookies();
  await signInAs(page, a.admin);
  await page.goto("/accountant/refunds");
  await page.locator('button:has-text("Approve")').dblclick();
  await expect(page.getByText("The provider confirmed the refund")).toBeVisible();
  expect(await a.state(inv.id)).toMatchObject({ status: "unpaid", paid: 0, payments: [{ status: "refunded" }] });
  expect(await a.ledger() - start).toBe(-10000);
  // The original receipt stays readable.
  await page.goto(`/receipts/${p.receipt_no}`);
  await expect(page.getByText("PKR 10,000").first()).toBeVisible();
});

test("a refund the provider doesn’t answer is never booked or resent by itself", async ({ page }) => {
  const inv = await a.invoice(3300);
  const reference = await pay(page, a, inv.no);
  const [p] = (await a.state(inv.id)).payments, start = await a.ledger();
  await signInAs(page, a.admin);
  await requestRefund(page, p.receipt_no, 3300);
  await expect(page.getByText("Refund requested")).toBeVisible();
  await sim("down", { merchant: a.merchant, on: true });
  await page.click('button:has-text("Approve")');
  await expect(page.getByText(/may or may not have gone through/)).toBeVisible();
  await sim("down", { merchant: a.merchant, on: false });
  expect(await a.ledger()).toBe(start);
  expect((await refunds(a)).at(-1)).toMatchObject({ status: "approved", provider_status: "unknown" });
  await expect(page.locator('button:has-text("Send again")')).toHaveCount(0);
  await page.click('button:has-text("Check with provider")');
  await expect(page.getByText(/does not show this refund/)).toBeVisible();
  // The provider now shows the whole payment as refunded.
  await sim("order", { reference, set: { code: "131", status: "Completed" } });
  await page.click('button:has-text("Check with provider")');
  await expect(page.getByText("The provider confirmed the refund")).toBeVisible();
  expect(await a.ledger() - start).toBe(-3300);
  // Its own refund, reported back by the provider, is not a surprise.
  await sim("notify", { reference });
  expect((await a.exceptions()).filter((e) => e.reference === reference)).toEqual([]);
});

test("without refund access the refund is made in the portal and booked with its reference", async ({ page }) => {
  const inv = await b.invoice(2200);
  await pay(page, b, inv.no);
  const [p] = (await b.state(inv.id)).payments, start = await b.ledger();
  await signInAs(page, b.admin);
  await requestRefund(page, p.receipt_no, 1200);
  await expect(page.getByText("Refund requested")).toBeVisible();
  await page.click('button:has-text("Approve")');
  await expect(page.getByText(/Make it in the provider’s portal/)).toBeVisible();
  expect(await b.ledger()).toBe(start);
  await page.click('button:has-text("Record as refunded")');
  await expect(page.getByText("Enter the refund reference from the provider’s portal.")).toBeVisible();
  await page.fill('input[name="reference"]', "JCREF-7781");
  await page.click('button:has-text("Record as refunded")');
  await expect(page.getByText("The provider confirmed the refund")).toBeVisible();
  expect(await b.state(inv.id)).toMatchObject({ status: "partial", paid: 1000 });
  expect(await b.ledger() - start).toBe(-1200);
  expect((await refunds(b)).at(-1)).toMatchObject({ status: "paid", provider_status: "confirmed", provider_ref: "JCREF-7781" });
});

test("a dispute reported by the provider is surfaced and staff decide whether to reverse the receipt", async ({ page }) => {
  const inv = await a.invoice(4400), reference = await pay(page, a, inv.no), start = await a.ledger();
  await sim("order", { reference, set: { code: "128", status: "Completed" } });
  await sim("notify", { reference });
  expect(await a.state(inv.id)).toMatchObject({ status: "paid", attempts: [{ status: "succeeded" }] });
  await signInAs(page, a.accountant);
  // An online receipt can't be reversed from the cash book, where the money would seem to come back by itself.
  const [p] = (await a.state(inv.id)).payments;
  await page.goto(`/accountant/cash-book?reverse=${p.id}`);
  await page.fill('input[name="reason"]', "Trying to reverse it here");
  await page.click('button:has-text("Reverse receipt")');
  await expect(page.getByText("This was paid online. Request a refund instead")).toBeVisible();
  await page.goto(`/accountant/reconciliation?view=exceptions&q=${reference}`);
  await expect(page.getByText("Disputed by the payer")).toBeVisible();
  await resolve(page, reference, "reverse", "Chargeback lost, money taken back by the bank");
  await expect(page.getByText(/was reversed and the invoice reopened/)).toBeVisible();
  expect(await a.state(inv.id)).toMatchObject({ status: "unpaid", paid: 0, payments: [{ status: "reversed" }] });
  expect(await a.ledger() - start).toBe(-4400);
});

test("settlement report import, filters and export keep collection and settlement apart", async ({ page }) => {
  const one = await a.invoice(1111), two = await a.invoice(2222);
  const r1 = await pay(page, a, one.no), r2 = await pay(page, a, two.no, { method: "MPAY" });
  const settled = addDays(today, 1);
  await signInAs(page, a.accountant);
  await page.goto("/accountant/reconciliation/import");
  await page.getByLabel("Statement CSV").setInputFiles({ name: "settlement.csv", mimeType: "text/csv", buffer: Buffer.from(`reference,amount,fee,settled_on\n${r1},1111,25.5,${settled}\nNOT-OURS,10,1,${settled}`) });
  await page.click('button:has-text("Preview matches")');
  await expect(page.getByText("Ready to match")).toBeVisible();
  await expect(page.getByText("No exact match")).toBeVisible();
  await page.click('button:has-text("Reconcile exact matches")');
  await expect(page.getByText("1 payments marked as matched.")).toBeVisible();
  const find = async (query: string) => { await page.goto(`/accountant/reconciliation?${query}`); return page.getByRole("region", { name: "Transactions" }); };
  let table = await find(`q=${r1}`);
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(table).toContainText("PKR 25.50");
  await expect(table).toContainText("PKR 1,085.50");
  await expect(table).toContainText("Settled");
  table = await find(`invoice=${two.no}`);
  await expect(table).toContainText("Awaiting");
  table = await find(`method=MPAY&range=all`);
  await expect(table).toContainText(two.no);
  await expect(table).not.toContainText(one.no);
  table = await find("student=nobody-here");
  await expect(table).toContainText("No transactions match these filters.");
  // It was collected today and settled tomorrow.
  table = await find(`basis=settled&range=custom&from=${settled}&to=${settled}`);
  await expect(table).toContainText(one.no);
  await expect(table).not.toContainText(two.no);
  table = await find(`basis=settled&range=custom&from=${today}&to=${today}`);
  await expect(table).not.toContainText(one.no);
  const csv = await (await page.request.get(`/accountant/reconciliation/export?range=all&q=${r1}`)).text();
  expect(csv).toContain(`1111,0,25.5,1085.5,${settled},completed,Yes`);
  expect(csv.trim().split("\r\n")).toHaveLength(2);
  const attempts = await (await page.request.get("/accountant/reconciliation/export?view=attempts&range=all")).text();
  expect(attempts).toContain(r2);
  // Fee records count the same receipts.
  await page.goto(`/accountant/fees?basis=paid&q=${two.no}`);
  await expect(page.getByText("PKR 2,222").first()).toBeVisible();
});

test("staff can check a stuck attempt with the provider, and parents can’t reach any of this", async ({ page }) => {
  const inv = await a.invoice(900);
  const context = await page.context().browser()!.newContext(), family = await context.newPage();
  await signInAs(family, a.parent);
  const reference = await openHostedPage(family, inv.no);
  await sim("order", { reference, outcome: "paid" });
  await family.goto("/accountant/reconciliation?view=attempts");
  await expect(family.getByText("Payment attempts")).toHaveCount(0);
  await context.close();
  await signInAs(page, a.accountant);
  await page.goto(`/accountant/reconciliation?view=attempts&q=${reference}`);
  await page.click('button:has-text("Check with provider")');
  await expect(page.getByText("Status: paid.")).toBeVisible();
  expect(await a.state(inv.id)).toMatchObject({ status: "paid", payments: [{ amount: 900 }] });
});
