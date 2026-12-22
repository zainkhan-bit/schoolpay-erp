/** Family checkout through a hosted page: paid, partial, declined, cancelled, expired, duplicate clicks and access. */
import { expect, test } from "@playwright/test";
import { choose, onlineSchool, openHostedPage, signInAs, sim, SIMULATOR, type OnlineSchool } from "./online-school";
import { db } from "./test-school";

test.skip(!SIMULATOR, "Needs the JazzCash simulator (npm run payments:simulator)");
test.describe.configure({ mode: "serial" });
let a: OnlineSchool, b: OnlineSchool;
test.beforeAll(async () => { a = await onlineSchool("pay-a"); b = await onlineSchool("pay-b"); });

test("a parent pays an invoice in full and the money reaches the receipt, invoice, cash book and history", async ({ page }) => {
  const inv = await a.invoice(12500), before = await a.ledger();
  await signInAs(page, a.parent);
  await page.goto("/parent/fees");
  await expect(page.locator(`a[href="/parent/fees/pay/${inv.no}"]`).first()).toBeVisible();
  await page.goto(`/parent/fees/pay/${inv.no}`);
  await expect(page.locator("#total")).toHaveValue(/12,500/);
  await expect(page.locator("#paid")).toHaveValue(/0/);
  await expect(page.locator("#out")).toHaveValue(/12,500/);
  await expect(page.locator('label:has(input[name="gateway"])')).toHaveText([/JazzCash Checkout.*JazzCash wallet/, /JazzCash Checkout.*Debit or credit card/]);
  const reference = await openHostedPage(page, inv.no);
  expect((await a.state(inv.id)).attempts).toMatchObject([{ status: "processing", reference }]);
  await page.click('button:has-text("Pay now")');
  await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(reference)).toBeVisible();
  const s = await a.state(inv.id);
  expect(s).toMatchObject({ status: "paid", paid: 12500, attempts: [{ status: "succeeded", amount: 12500 }] });
  expect(s.payments).toHaveLength(1);
  expect(s.payments[0]).toMatchObject({ amount: 12500, status: "completed", online_key: s.attempts[0].id, reference: s.attempts[0].provider_ref });
  expect(await a.ledger() - before).toBe(12500);
  await page.click('a:has-text("View receipt")');
  await expect(page.getByText(s.payments[0].receipt_no).first()).toBeVisible();
  await page.goto("/parent/fees");
  await expect(page.locator("#history").getByText(s.payments[0].receipt_no)).toBeVisible();
  const [note] = await db<{ n: number }[]>`select count(*)::int as n from notifications where user_id = ${a.parent.id} and title = 'Payment received' and body like ${`%${s.payments[0].receipt_no}%`}`;
  expect(note.n).toBe(1);
});

test("a part payment leaves the rest open, and a school can require the full balance", async ({ page }) => {
  const inv = await a.invoice(9000);
  await signInAs(page, a.parent);
  await openHostedPage(page, inv.no, { amount: 4000.5, method: "MPAY" });
  await page.click('button:has-text("Pay now")');
  await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible({ timeout: 30_000 });
  expect(await a.state(inv.id)).toMatchObject({ status: "partial", paid: 4000.5 });
  await db`insert into school_settings (school_id, key, value) values (${a.id}, 'fees', '{"onlinePartial": false}')`;
  try {
    await page.goto(`/parent/fees/pay/${inv.no}`);
    await expect(page.locator("#amount")).toHaveValue("4999.5");
    // A changed form still can't pay less: the amount is decided on the server.
    await page.locator("#amount").evaluate((el: HTMLInputElement) => { el.removeAttribute("readonly"); el.removeAttribute("min"); el.value = "1000"; });
    await choose(page, "JazzCash Checkout", "Debit or credit card");
    await page.click('button:has-text("Continue to payment")');
    await expect(page.getByText(/has to be paid at once/)).toBeVisible();
    expect((await a.state(inv.id)).attempts).toHaveLength(1);
  } finally {
    await db`delete from school_settings where school_id = ${a.id} and key = 'fees'`;
  }
});

test("declined and cancelled payments change nothing and can be retried", async ({ page }) => {
  const inv = await a.invoice(3000);
  await signInAs(page, a.parent);
  await openHostedPage(page, inv.no);
  await page.click('button:has-text("Decline the payment")');
  await expect(page.getByRole("heading", { name: "Payment failed" })).toBeVisible({ timeout: 30_000 });
  await page.click('a:has-text("Start a new payment")');
  await openHostedPage(page, inv.no);
  await page.click('button:has-text("Cancel")');
  await expect(page.getByRole("heading", { name: "Payment cancelled" })).toBeVisible({ timeout: 30_000 });
  expect(await a.state(inv.id)).toMatchObject({ status: "unpaid", paid: 0, payments: [], attempts: [{ status: "failed" }, { status: "cancelled" }] });
  await openHostedPage(page, inv.no);
  await page.click('button:has-text("Pay now")');
  await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible({ timeout: 30_000 });
  expect((await a.state(inv.id)).payments).toHaveLength(1);
});

test("an unfinished payment expires and a new one can start; a late confirmation is still accepted", async ({ page }) => {
  const inv = await a.invoice(2500);
  await signInAs(page, a.parent);
  const reference = await openHostedPage(page, inv.no);
  // The provider lost the order, and its time ran out.
  await sim("order", { reference, set: { status: "Failed", code: "199" } });
  await db`update payment_intents set expires_at = now() - interval '10 minutes', checked_at = null where reference = ${reference}`;
  await page.goto(`/parent/fees/pay/${inv.no}`);
  await expect(page.getByText(/waiting for confirmation/)).toHaveCount(0);
  await openHostedPage(page, inv.no);
  expect((await a.state(inv.id)).attempts.map((x) => x.status)).toEqual(["expired", "processing"]);
  await page.click('button:has-text("Pay now")');
  await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible({ timeout: 30_000 });
  // The first order turns out to be paid after all: nothing is lost, the money waits for staff.
  await sim("order", { reference, outcome: "paid" });
  await sim("notify", { reference });
  const s = await a.state(inv.id);
  expect(s).toMatchObject({ status: "paid", paid: 2500 });
  expect(s.payments).toHaveLength(1);
  expect((await a.exceptions()).filter((e) => e.reference === reference)).toMatchObject([{ kind: "excess", amount: 2500, status: "open" }]);
});

test("double clicks, two tabs and reloads create one attempt; another parent’s open payment blocks a second charge", async ({ page, context }) => {
  const inv = await a.invoice(7000);
  await signInAs(page, a.parent);
  const tab = await context.newPage();
  for (const p of [page, tab]) {
    await p.goto(`/parent/fees/pay/${inv.no}`);
    await choose(p, "JazzCash Checkout", "JazzCash wallet");
  }
  await Promise.all([page, tab].map((p) => p.locator('button:has-text("Continue to payment")').dblclick()));
  await expect.poll(async () => (await a.state(inv.id)).attempts.length).toBe(1);
  await page.waitForTimeout(1500);
  const [attempt] = (await a.state(inv.id)).attempts;
  expect((await a.state(inv.id)).attempts).toHaveLength(1);
  await page.goto(`/parent/fees/pay/${inv.no}`);
  await expect(page.getByText(/waiting for confirmation/)).toBeVisible();
  await expect(page.locator('button:has-text("Continue to payment")')).toHaveCount(0);
  // The student opens the same bill while the parent is still at the provider.
  const other = await context.browser()!.newContext(), kid = await other.newPage();
  await signInAs(kid, a.student);
  await kid.goto(`/student/fees/pay/${inv.no}`);
  await expect(kid.getByText(/waiting for confirmation/)).toBeVisible();
  await expect(kid.locator('button:has-text("Continue to payment")')).toHaveCount(0);
  // The student can't look into the parent's payment either.
  await kid.goto(`/student/fees/pay/${inv.no}/pending?intent=${attempt.id}`);
  await expect(kid.getByText(attempt.reference)).toHaveCount(0);
  await other.close();
  // Giving up checks with the provider first and frees the invoice.
  await page.goto(`/parent/fees/pay/${inv.no}/pending?intent=${attempt.id}`);
  await page.click('button:has-text("Cancel this payment")');
  await expect(page.getByText("The payment was cancelled")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('button:has-text("Continue to payment")')).toBeVisible();
});

test("a student can pay their own invoice", async ({ page }) => {
  const inv = await a.invoice(1500);
  await signInAs(page, a.student);
  await page.goto("/student/fees");
  await expect(page.locator(`a[href="/student/fees/pay/${inv.no}"]`).first()).toBeVisible();
  await openHostedPage(page, inv.no, { portal: "student" });
  await page.click('button:has-text("Pay now")');
  await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/student\/fees\/pay\//);
  expect((await a.state(inv.id)).status).toBe("paid");
  // The guardian hears about it as well.
  const [note] = await db<{ n: number }[]>`select count(*)::int as n from notifications where user_id = ${a.parent.id} and body like ${`%${(await a.state(inv.id)).payments[0].receipt_no}%`}`;
  expect(note.n).toBe(1);
});

test("nobody can open or pay an invoice of another family or school", async ({ page }) => {
  const theirs = await b.invoice(5000), voided = await a.invoice(4000);
  await db`update invoices set status = 'void' where id = ${voided.id}`;
  await signInAs(page, a.parent);
  await page.goto(`/parent/fees/pay/${theirs.no}`);
  await expect(page.locator('button:has-text("Continue to payment")')).toHaveCount(0);
  await expect(page.getByText("PKR 5,000")).toHaveCount(0);
  await page.goto(`/parent/fees/pay/${voided.no}`);
  await expect(page.getByText("voided by the school")).toBeVisible();
  // An unrelated parent of the same school.
  const stranger = await a.user("Other Parent", "parent");
  await db`insert into guardians (school_id, user_id, name, phone) values (${a.id}, ${stranger.id}, 'Other Parent', '03007654321')`;
  const mine = await a.invoice(4100);
  await page.context().clearCookies();
  await signInAs(page, stranger);
  await page.goto(`/parent/fees/pay/${mine.no}`);
  await expect(page.getByText("PKR 4,100")).toHaveCount(0);
  expect((await b.state(theirs.id)).attempts).toHaveLength(0);
});

test("when an accountant takes cash during checkout, the balance stays right and the extra money is held", async ({ page, browser }) => {
  const inv = await a.invoice(6000), before = await a.ledger();
  await signInAs(page, a.parent);
  const reference = await openHostedPage(page, inv.no);
  const desk = await (await browser.newContext()).newPage();
  await signInAs(desk, a.accountant);
  await db.begin(async (tx) => {
    // The counter payment, as the collection desk posts it.
    const [{ n }] = await tx<{ n: number }[]>`select nextval('receipt_no_seq')::int as n`;
    await tx`insert into payments (school_id, invoice_id, student_id, receipt_no, amount, method, status, received_by) values (${a.id}, ${inv.id}, ${a.studentId}, ${`RCPT-${n}`}, 4000, 'cash', 'completed', ${a.accountant.id})`;
    await tx`update invoices set paid = 4000, status = 'partial' where id = ${inv.id}`;
  });
  await page.click('button:has-text("Pay now")');
  await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/was more than the invoice still needed/)).toBeVisible();
  const s = await a.state(inv.id);
  expect(s).toMatchObject({ status: "paid", paid: 6000 });
  expect(s.payments.map((p) => p.amount)).toEqual([4000, 2000]);
  expect((await a.exceptions()).filter((e) => e.reference === reference)).toMatchObject([{ kind: "excess", amount: 4000 }]);
  // All 6,000 that JazzCash collected is in the bank account, matched to an invoice or not.
  expect(await a.ledger() - before).toBe(6000);
  await desk.context().close();
});
