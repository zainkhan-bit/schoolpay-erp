/** What the provider tells the server: signatures, mismatches, duplicates, order of arrival, outages and concurrent payments. */
import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { onlineSchool, openHostedPage, signInAs, sim, SIMULATOR, type OnlineSchool } from "./online-school";
import { db } from "./test-school";

test.skip(!SIMULATOR, "Needs the JazzCash simulator (npm run payments:simulator)");
test.describe.configure({ mode: "serial" });
let a: OnlineSchool, b: OnlineSchool;
test.beforeAll(async () => { a = await onlineSchool("ipn-a"); b = await onlineSchool("ipn-b"); });

const ipn = (schoolId: number) => `/api/payments/ipn/jazzcash/${schoolId}`;
const sign = (fields: Record<string, string>, salt: string) => ({
  ...fields, pp_SecureHash: createHmac("sha256", salt).update([salt, ...Object.keys(fields).sort().map((k) => fields[k]).filter(Boolean)].join("&")).digest("hex"),
});
/** Opens the provider's page for a fresh invoice and leaves it there. */
async function atProvider(page: Page, amount: number) {
  const inv = await a.invoice(amount);
  return { inv, reference: await openHostedPage(page, inv.no) };
}
test.beforeEach(async ({ page }) => { await signInAs(page, a.parent); });

test("a parent who never comes back still gets the payment, the receipt and an alert", async ({ page }) => {
  const { inv, reference } = await atProvider(page, 5200);
  await page.click('button:has-text("Pay, then close the browser")');
  // Closing while that page is still loading once hung the test, and isn't what is tested here.
  await expect(page.getByRole("heading", { name: "Payment complete" })).toBeVisible();
  await page.close();
  await expect.poll(async () => (await a.state(inv.id)).status, { timeout: 20_000 }).toBe("paid");
  const s = await a.state(inv.id);
  expect(s.payments).toHaveLength(1);
  const notice = async () => (await db<{ outcome: string; payload: Record<string, string> }[]>`select outcome, payload from payment_webhook_events where intent_id = ${s.attempts[0].id} and source = 'ipn'`)[0];
  // The provider's message is marked as handled a moment after the payment is saved.
  await expect.poll(async () => (await notice()).outcome).toBe("succeeded");
  const event = await notice();
  expect(event.payload.pp_TxnRefNo).toBe(reference);
  expect(Object.keys(event.payload).filter((k) => /hash|password/i.test(k))).toEqual([]);
});

test("notifications that are not signed by this school’s merchant account are refused and recorded", async ({ page, request }) => {
  const { inv, reference } = await atProvider(page, 5300);
  await sim("order", { reference, outcome: "paid" });
  const fields = { pp_TxnRefNo: reference, pp_MerchantID: a.merchant, pp_ResponseCode: "121", pp_TxnCurrency: "PKR" };
  expect((await request.post(ipn(a.id), { data: fields })).status()).toBe(401);
  expect((await request.post(ipn(a.id), { data: { ...fields, pp_SecureHash: "0".repeat(64) } })).status()).toBe(401);
  // Correctly signed, but by another school's account, sent to this school and to its own.
  const foreign = sign(fields, `sim-salt-${b.id}`);
  expect((await request.post(ipn(a.id), { data: foreign })).status()).toBe(401);
  expect((await request.post(ipn(b.id), { data: foreign })).status()).toBe(200);
  // Tampered after signing.
  expect((await request.post(ipn(a.id), { data: { ...sign(fields, `sim-salt-${a.id}`), pp_TxnRefNo: "SP0000" } })).status()).toBe(401);
  expect((await request.post("/api/payments/ipn/jazzcash/999999", { data: fields })).status()).toBe(404);
  expect((await request.post("/api/payments/ipn/stripe/1", { data: fields })).status()).toBe(404);
  expect(await a.state(inv.id)).toMatchObject({ status: "unpaid", payments: [], attempts: [{ status: "processing" }] });
  expect(await b.exceptions()).toMatchObject([{ kind: "unmatched", reference }]);
  const [log] = await db<{ n: number }[]>`select count(*)::int as n from audit_log where school_id = ${a.id} and action = 'payment.callback_rejected'`;
  expect(log.n).toBe(4);
});

test("the browser return alone can’t mark a payment as paid", async ({ page }) => {
  const { inv, reference } = await atProvider(page, 5400);
  // A genuine, signed "success" replayed by the browser while the provider itself still says pending.
  const fields = sign({ pp_TxnRefNo: reference, pp_MerchantID: a.merchant, pp_ResponseCode: "000", pp_Amount: "540000", pp_TxnCurrency: "PKR" }, `sim-salt-${a.id}`);
  const res = await page.request.post(`/api/payments/return/jazzcash/${a.id}`, { form: fields, maxRedirects: 0 });
  expect(res.status()).toBe(303);
  expect(res.headers().location).toContain(`/parent/fees/pay/${inv.no}/pending?intent=`);
  expect(await a.state(inv.id)).toMatchObject({ status: "unpaid", payments: [], attempts: [{ status: "processing" }] });
  await page.goto(res.headers().location);
  await expect(page.getByRole("heading", { name: "Payment verification pending" })).toBeVisible();
  await expect(page.getByText(reference)).toBeVisible();
  // Confirmation arrives later; the open page notices, or the parent asks.
  await sim("order", { reference, outcome: "paid" });
  await db`update payment_intents set checked_at = null where reference = ${reference}`;
  await page.click('button:has-text("Check payment status")');
  await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible({ timeout: 30_000 });
});

const mismatches: [string, Record<string, unknown>, string][] = [
  ["a different amount", { reportAmount: "100" }, "amount_mismatch"],
  ["another merchant account", { reportMerchant: "SOMEONE" }, "merchant_mismatch"],
  ["another currency", { currency: "USD" }, "currency_mismatch"],
  ["no amount at all", { hideAmount: true }, "amount_unconfirmed"],
];
for (const [name, set, kind] of mismatches) {
  test(`a confirmation with ${name} waits for staff instead of being posted`, async ({ page }) => {
    const { inv, reference } = await atProvider(page, 5500);
    await sim("order", { reference, outcome: "paid", set });
    await sim("notify", { reference });
    expect(await a.state(inv.id)).toMatchObject({ status: "unpaid", payments: [], attempts: [{ status: "review" }] });
    expect((await a.exceptions()).filter((e) => e.reference === reference)).toMatchObject([{ kind, status: "open" }]);
    await page.goto(`/parent/fees/pay/${inv.no}`);
    await expect(page.getByText(/under review by the accounts office/)).toBeVisible();
    await expect(page.locator('button:has-text("Continue to payment")')).toHaveCount(0);
  });
}

test("the same confirmation twenty times, through every route at once, posts one payment", async ({ page, request }) => {
  const { inv, reference } = await atProvider(page, 5600);
  const before = await a.ledger();
  await sim("order", { reference, outcome: "paid" });
  await Promise.all([
    ...Array.from({ length: 16 }, () => sim("notify", { reference })),
    ...Array.from({ length: 4 }, () => request.get("/api/cron/payments", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } })),
  ]);
  const s = await a.state(inv.id);
  expect(s).toMatchObject({ status: "paid", paid: 5600 });
  expect(s.payments).toHaveLength(1);
  expect(await a.ledger() - before).toBe(5600);
  expect((await a.exceptions()).filter((e) => e.reference === reference)).toEqual([]);
  const [n] = await db<{ events: number; posted: number }[]>`select (select count(*) from payment_webhook_events where intent_id = ${s.attempts[0].id})::int as events,
    (select count(*) from audit_log where school_id = ${a.id} and action = 'payment.online_confirmed' and entity_id = ${s.attempts[0].id})::int as posted`;
  expect(n).toEqual({ events: 1, posted: 1 });
});

test("a failed or expired message that arrives late does not undo a confirmed payment", async ({ page }) => {
  const { inv, reference } = await atProvider(page, 5700);
  await page.click('button:has-text("Pay now")');
  await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible({ timeout: 30_000 });
  for (const [code, status] of [["999", "Failed"], ["199", "Failed"], ["157", "Pending"]]) {
    await sim("order", { reference, set: { code, status } });
    expect((await sim<{ status: number }>("notify", { reference })).status).toBe(200);
  }
  expect(await a.state(inv.id)).toMatchObject({ status: "paid", paid: 5700, attempts: [{ status: "succeeded" }] });
  // The other way round: failed first, then the provider corrects itself.
  const second = await atProvider(page, 5750);
  await sim("order", { reference: second.reference, outcome: "failed" });
  await sim("notify", { reference: second.reference });
  expect((await a.state(second.inv.id)).attempts[0].status).toBe("failed");
  await sim("order", { reference: second.reference, outcome: "paid" });
  await sim("notify", { reference: second.reference });
  expect(await a.state(second.inv.id)).toMatchObject({ status: "paid", attempts: [{ status: "succeeded" }] });
  expect((await a.state(second.inv.id)).payments).toHaveLength(1);
});

test("when the provider can’t be reached nothing is guessed, and the background check finishes the job", async ({ page, request }) => {
  const { inv, reference } = await atProvider(page, 5800);
  await sim("order", { reference, outcome: "paid" });
  await sim("down", { merchant: a.merchant, on: true });
  try {
    expect((await sim<{ status: number }>("notify", { reference })).status).toBe(200);
    const [attempt] = (await a.state(inv.id)).attempts;
    expect(attempt.status).toBe("processing");
    await db`update payment_intents set checked_at = null where id = ${attempt.id}`;
    await page.goto(`/parent/fees/pay/${inv.no}/pending?intent=${attempt.id}`);
    await page.click('button:has-text("Cancel this payment")');
    await expect(page.getByText(/could not be reached just now/)).toBeVisible();
    expect((await a.state(inv.id)).attempts[0].status).toBe("processing");
  } finally {
    await sim("down", { merchant: a.merchant, on: false });
  }
  expect((await request.get("/api/cron/payments")).status()).toBe(401);
  await db`update payment_intents set next_check_at = now(), checked_at = null where reference = ${reference}`;
  expect((await request.get("/api/cron/payments", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } })).ok()).toBe(true);
  await expect.poll(async () => (await a.state(inv.id)).status).toBe("paid");
});

test("cash at the counter and an online confirmation at the same moment never overpay the invoice or lose money", async ({ page, browser }) => {
  // The desk collects over all open invoices, so this student must owe only this one.
  await db`update invoices set status = 'void' where school_id = ${a.id} and status in ('unpaid','partial','overdue')`;
  const { inv, reference } = await atProvider(page, 6000);
  const context = await browser.newContext(), desk = await context.newPage();
  await signInAs(desk, a.accountant);
  await desk.goto(`/accountant/collect?family=${a.guardianId}&student=${a.studentId}`);
  await desk.fill('input[name="amount"]', "6000");
  await sim("order", { reference, outcome: "paid" });
  await Promise.all([desk.click('button:has-text("Record payment")'), sim("notify", { reference })]);
  await desk.waitForTimeout(3000);
  const s = await a.state(inv.id);
  expect(s).toMatchObject({ status: "paid", paid: 6000, attempts: [{ status: "succeeded" }] });
  expect(s.payments).toHaveLength(1);
  const held = (await a.exceptions()).filter((e) => e.reference === reference);
  // Whoever got the invoice lock first: online money is either on the receipt or held, never both and never neither.
  expect(held.length).toBe(s.payments[0].online_key ? 0 : 1);
  await context.close();
});
