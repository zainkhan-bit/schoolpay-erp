/** After checkout: late answers, checks that didn't run, and following one payment from checkout to receipt. */
import { expect, test, type APIRequestContext } from "@playwright/test";
import { onlineSchool, openHostedPage, signInAs, sim, SIMULATOR, type OnlineSchool } from "./online-school";
import { db } from "./test-school";

test.skip(!SIMULATOR, "Needs the JazzCash simulator (npm run payments:simulator)");
test.describe.configure({ mode: "serial" });
let a: OnlineSchool;
test.beforeAll(async () => { a = await onlineSchool("follow-up"); });
const lateJobs = async (request: APIRequestContext) => ((await (await request.get("/api/monitor", { headers: { authorization: "Bearer e2e-monitor-secret" } })).json()).checks as { key: string; ok: boolean }[]).filter((c) => !c.ok).map((c) => c.key);
const auth = { headers: { authorization: "Bearer e2e-cron-secret" } };

test("a missed recheck is reported, and the next run posts the payment once", async ({ page, browser, request }) => {
  const inv = await a.invoice(4100);
  await signInAs(page, a.parent);
  const reference = await openHostedPage(page, inv.no);
  // The family paid, but the provider's message never arrived and the check job has been silent for an hour.
  await sim("order", { reference, outcome: "paid" });
  await db`update payment_intents set next_check_at = now() - interval '1 hour', checked_at = null where reference = ${reference}`;
  await db`update job_runs set started_at = started_at - interval '2 hours', finished_at = finished_at - interval '2 hours' where job = 'payments'`;
  expect(await lateJobs(request)).toContain("job-payments");
  const office = await browser.newPage();
  await signInAs(office, a.accountant);
  await office.goto("/accountant/reconciliation");
  await expect(office.getByText("1 online payment is still waiting for a check that should have run by now.")).toBeVisible();

  const runs = await Promise.all([1, 2, 3].map(() => request.get("/api/cron/payments", auth)));
  for (const r of runs) expect(r.status()).toBe(200);
  await expect.poll(async () => (await a.state(inv.id)).status).toBe("paid");
  expect((await a.state(inv.id)).payments).toHaveLength(1);
  expect(await lateJobs(request)).not.toContain("job-payments");
  await office.reload();
  await expect(office.getByText(/should have run by now/)).toHaveCount(0);

  // A delayed message from the provider about the same payment changes nothing.
  await sim("notify", { reference });
  await office.waitForTimeout(500);
  expect((await a.state(inv.id)).payments).toHaveLength(1);
  expect(await a.ledger()).toBe(4100);
});

test("staff can trace a payment from any of its references", async ({ page, browser }) => {
  const [p] = await db<{ receipt_no: string; reference: string; provider_ref: string; invoice_no: string }[]>`
    select p.receipt_no, i.reference, i.provider_ref, v.invoice_no from payments p join payment_intents i on i.payment_id = p.id join invoices v on v.id = p.invoice_id where p.school_id = ${a.id} limit 1`;
  await signInAs(page, a.accountant);
  for (const q of [p.receipt_no, p.reference, p.provider_ref, p.invoice_no]) {
    await page.goto(`/accountant/reconciliation/trace?q=${encodeURIComponent(q)}`);
    const card = page.locator(`[data-trace="${p.reference}"]`);
    for (const step of ["Checkout started", "Family sent to the provider", "Money confirmed", `Receipt ${p.receipt_no}`, "Cash book entry"]) await expect(card.getByText(step, { exact: true })).toBeVisible();
  }
  await page.goto(`/receipts/${p.receipt_no}`);
  await expect(page.getByText("Payment reference")).toBeVisible();
  await expect(page.getByText(p.reference, { exact: true })).toBeVisible();
  // Another school finds nothing.
  const b = await onlineSchool("follow-up-b", { connected: false }), other = await browser.newPage();
  await signInAs(other, b.accountant);
  await other.goto(`/accountant/reconciliation/trace?q=${p.receipt_no}`);
  await expect(other.getByText("No payment at this school has the reference")).toBeVisible();
});

test("when the provider never answers, a person is asked to look, and a later answer closes that", async ({ page, request }) => {
  const inv = await a.invoice(4200);
  await signInAs(page, a.parent);
  const reference = await openHostedPage(page, inv.no);
  await sim("down", { merchant: a.merchant, on: true });
  try {
    await db`update payment_intents set next_check_at = now(), checked_at = null, check_count = 9 where reference = ${reference}`;
    expect((await request.get("/api/cron/payments", auth)).status()).toBe(200);
  } finally { await sim("down", { merchant: a.merchant, on: false }); }
  expect((await a.exceptions()).filter((e) => e.kind === "no_answer")).toMatchObject([{ reference, status: "open", amount: 4200 }]);
  expect((await a.state(inv.id)).status).toBe("unpaid");
  await sim("order", { reference, outcome: "paid" });
  await db`update payment_intents set checked_at = null, next_check_at = now() where reference = ${reference}`;
  await request.get("/api/cron/payments", auth);
  await expect.poll(async () => (await a.state(inv.id)).status).toBe("paid");
  expect((await a.exceptions()).filter((e) => e.kind === "no_answer")).toMatchObject([{ status: "resolved", resolution: "confirmed" }]);
});
