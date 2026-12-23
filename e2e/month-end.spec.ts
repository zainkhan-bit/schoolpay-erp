/** Closing a fee month: imported arrears, new fees, part payments, discounts, a refund and a settlement that comes a month later. */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { readSpreadsheet } from "../src/lib/spreadsheet";
import { addMonths, lastDay, monthLabel } from "../src/lib/month-close-core";
import { signIn, trackErrors } from "./helpers";
import { db, testSchool, today, type TestSchool } from "./test-school";

test.describe.configure({ mode: "serial" });
const now = today.slice(0, 7), P = addMonths(now, -1), Q = addMonths(now, -2), url = `/accountant/month-end/${P}`;
let s: TestSchool, admin: Page, accountant: Page;
const inv: Record<string, string> = {}, ids: Record<string, number> = {};
const newPage = async (browser: Browser, email: string) => { const p = await (await browser.newContext()).newPage(); await signIn(p, email); return p; };
const rupees = (n: number) => `${n < 0 ? "PKR -" : "PKR "}${Math.abs(n).toLocaleString("en-PK")}`;
const figure = async (page: Page, line: string) => { const t = (await page.locator(`tr[data-line="${line}"] td`).last().innerText()).trim(); return Number(t.replace(/[^\d.-]/g, "")); };
const figures = async (page: Page, lines: string[]) => Object.fromEntries(await Promise.all(lines.map(async (l) => [l, await figure(page, l)])));
const EXPECTED = { opening: 700, brought: 2500, fees: 25000, discounts: -500, late_fees: 200, adjustments: -400, collections: -13000, refunds: 1000, reversals: 0, closing: 15500, received_cash: 6000, received_bank: 2000, received_online: 5000, money_refunded: -1000, gateway_in: 5000, settled: 0, unsettled: 5000 };

async function invoice(key: string, student: string, issued: string, amount: number, over: { discount?: number; kind?: string; due?: string } = {}) {
  inv[key] = `ME-${s.id}-${key}`;
  [{ id: ids[key] }] = await db<{ id: number }[]>`insert into invoices (school_id, student_id, invoice_no, period, kind, issued_on, due_on, amount, discount, status) values (${s.id}, ${s.student[student]}, ${inv[key]}, ${key}, ${over.kind ?? "fees"}, ${issued}, ${over.due ?? issued}, ${amount}, ${over.discount ?? 0}, 'overdue') returning id`;
}
/** A receipt as the counter would have posted it on that day. */
async function pay(key: string, student: string, amount: number, at: string, method = "cash", online?: string) {
  const [{ id, receipt_no }] = await db<{ id: number; receipt_no: string }[]>`insert into payments (school_id, invoice_id, student_id, receipt_no, amount, method, reference, status, gateway, online_key, received_at) values (${s.id}, ${ids[key]}, ${s.student[student]}, 'RCPT-' || lpad(nextval('receipt_no_seq')::text, 6, '0'), ${amount}, ${method}, ${online ?? ""}, 'completed', ${online ? "JazzCash" : null}, ${online ?? null}, ${at}) returning id, receipt_no`;
  await db`update invoices set paid = paid + ${amount}, status = case when paid + ${amount} >= amount - discount + fine then 'paid' else 'partial' end where id = ${ids[key]}`;
  await db`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id) values (${s.id}, (${at}::timestamptz at time zone 'Asia/Karachi')::date, ${receipt_no}, 'in', ${amount}, ${method === "cash" ? "cash" : "bank"}, 'payment', ${id})`;
  return { id, receipt_no };
}

test.beforeAll(async ({ browser }) => {
  s = await testSchool("month", [[5, ["A"], 30]]);
  for (const [i, n] of ["Ava", "Bano", "Chand", "Dua", "Eman"].entries()) await s.addStudent(n, "5A", i + 1);
  await invoice("old", "Ava", `${Q}-05`, 1000);
  await pay("old", "Ava", 300, `${Q}-20T10:00:00+05:00`);
  await db`update invoices set fine = 200, fine_applied_at = ${`${P}-10T02:00:00+05:00`} where id = ${ids.old}`;
  await invoice("moved", "Bano", `${P}-01`, 2500, { kind: "opening" });
  for (const n of ["Ava", "Bano", "Chand", "Dua", "Eman"]) await invoice(n, n, `${P}-03`, 5000, { discount: n === "Ava" ? 500 : 0 });
  await pay("old", "Ava", 900, `${P}-12T10:00:00+05:00`);
  await pay("Bano", "Bano", 2000, `${P}-15T10:00:00+05:00`, "bank");
  const dua = await pay("Dua", "Dua", 5000, `${P}-16T10:00:00+05:00`);
  await db`insert into refunds (school_id, payment_id, amount, reason, status, confirmed_at) values (${s.id}, ${dua.id}, 1000, 'Paid twice at the counter', 'paid', ${`${P}-20T11:00:00+05:00`})`;
  await db`update invoices set paid = 4000, status = 'partial' where id = ${ids.Dua}`;
  await db`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type) values (${s.id}, ${`${P}-20`}, 'Refund', 'out', 1000, 'bank', 'refund')`;
  // Half an hour before and after midnight in Karachi, on the same day in UTC.
  await pay("Eman", "Eman", 100, `${lastDay(P)}T23:30:00+05:00`);
  await pay("Eman", "Eman", 150, `${now}-01T00:30:00+05:00`);
  const attempt = `me-${s.run}`, chand = await pay("Chand", "Chand", 5000, `${P}-28T10:00:00+05:00`, "online", attempt);
  await db`insert into payment_intents (id, school_id, invoice_id, amount, gateway, status, payment_id, mode, merchant_id, reference, method, confirmed_at, confirmed_amount, provider_ref) values (${attempt}, ${s.id}, ${ids.Chand}, 5000, 'JazzCash', 'succeeded', ${chand.id}, 'sandbox', 'M1', ${`SPME${s.id}`}, 'wallet', ${`${P}-28T10:00:00+05:00`}, 5000, ${`PR${s.id}`})`;
  // Money that was confirmed with another amount, and a transfer nobody has verified yet.
  await db`insert into payment_intents (id, school_id, invoice_id, amount, gateway, status, mode, reference, method, created_at, sent_at) values (${`${attempt}-x`}, ${s.id}, ${ids.Eman}, 700, 'JazzCash', 'review', 'sandbox', ${`SPMEX${s.id}`}, 'wallet', ${`${P}-21T10:00:00+05:00`}, ${`${P}-21T10:00:00+05:00`})`;
  await db`insert into payment_exceptions (school_id, intent_id, kind, amount, provider, reference, detail, created_at) values (${s.id}, ${`${attempt}-x`}, 'amount_mismatch', 650, 'JazzCash', ${`SPMEX${s.id}`}, 'PKR 650 confirmed instead of 700.', ${`${P}-21T10:00:00+05:00`})`;
  await db`insert into payment_intents (id, school_id, invoice_id, amount, gateway, status, mode, reference, method, created_at, sent_at, transfer_ref, transfer_key, transferred_on) values (${`${attempt}-t`}, ${s.id}, ${ids.Ava}, 800, 'Bank transfer', 'processing', 'manual', ${`SPMET${s.id}`}, 'bank_transfer', ${`${P}-26T10:00:00+05:00`}, ${`${P}-26T10:00:00+05:00`}, ${`TRX${s.id}`}, ${`TRX${s.id}`}, ${`${P}-26`})`;
  admin = await newPage(browser, s.admin.email);
  accountant = await newPage(browser, (await s.user("Close Accountant", "accountant")).email);
});

test("a correction has its own day, and the month's figures come from the books", async () => {
  const errors = trackErrors(accountant);
  await accountant.goto(`/invoices/${inv.Bano}`);
  await accountant.locator("#kind").selectOption("discount");
  await accountant.fill("#amount", "400");
  await accountant.fill("#effective_on", `${P}-17`);
  await accountant.fill("#reason", "Sports captain, agreed by the principal");
  await accountant.getByRole("button", { name: "Save the correction" }).click();
  await expect(accountant.getByText("The correction was saved.")).toBeVisible();
  await accountant.goto("/accountant/month-end");
  await accountant.getByRole("link", { name: monthLabel(P) }).click();
  await accountant.waitForURL(`**${url}`);
  expect(await figures(accountant, Object.keys(EXPECTED))).toEqual(EXPECTED);
  await expect(accountant.locator("[data-net]")).toHaveText(rupees(12000));
  // The end of the month is what every invoice still owed that night, worked out here on its own.
  const [{ owed }] = await db`select sum(amount - discount + fine - paid) + 150 as owed from invoices where school_id = ${s.id}`;
  expect(owed).toBe(EXPECTED.closing);
  // From a total to its receipts.
  await accountant.locator('tr[data-line="collections"]').getByRole("link").click();
  await expect(accountant.locator("#entries").getByRole("row")).toHaveCount(6);
  await expect(accountant.locator("#entries")).toContainText("Eman Tester");
  expect((await new AxeBuilder({ page: accountant }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations.map((v) => v.id)).toEqual([]);
  expect(errors).toEqual([]);
});

test("confirmed money that is not posted blocks the close; a waiting transfer needs a reason", async () => {
  await accountant.goto(url);
  await expect(accountant.locator('[data-issue="confirmed"]')).toContainText("Must be settled");
  await expect(accountant.getByRole("button", { name: "Send for review" })).toHaveCount(0);
  await accountant.goto("/accountant/reconciliation?view=exceptions");
  await accountant.getByLabel(/What to do with exception/).selectOption("close");
  await accountant.getByLabel(/^Reason for SPMEX/).fill("Provider returned it to the family");
  await accountant.getByRole("button", { name: "Resolve" }).click();
  await accountant.waitForURL(/done=/);
  await accountant.goto(url);
  await expect(accountant.locator('[data-issue="transfers"]')).toContainText("Can be carried forward");
  await accountant.fill("#reason-transfers", "Bank statement arrives next week");
  await accountant.fill("#reason-unreconciled", "Provider report comes in the new month");
  await accountant.fill("#note", "First close");
  await accountant.getByRole("button", { name: "Send for review" }).click();
  await expect(accountant.getByText(/Sent for review\. The administrator/)).toBeVisible();
  await expect(accountant.getByRole("button", { name: "Approve and close" })).toHaveCount(0);
});

test("the administrator approves once, even with two windows, and the running month can't be closed", async () => {
  await admin.goto(url);
  const second = await admin.context().newPage();
  await second.goto(url);
  await expect(admin.getByText("Bank statement arrives next week")).toBeVisible();
  for (const p of [admin, second]) { await p.waitForLoadState("networkidle"); await p.getByRole("button", { name: "Approve and close" }).click(); }
  await Promise.all([admin, second].map((p) => p.getByRole("alertdialog").getByRole("button", { name: "Approve and close" }).click()));
  await Promise.all([admin, second].map((p) => p.waitForURL(/done=approved|error=state/)));
  expect([admin.url(), second.url()].filter((u) => u.includes("done=approved"))).toHaveLength(1);
  const saved = await db<{ version: number; prepared_name: string; approved_name: string }[]>`select version, prepared_name, approved_name from fee_month_versions where school_id = ${s.id}`;
  expect(saved).toEqual([{ version: 1, prepared_name: "Close Accountant", approved_name: "Office Admin" }]);
  await second.close();
  await admin.goto(`/accountant/month-end/${now}`);
  await expect(admin.getByText(/is not over yet/)).toBeVisible();
});

test("a closed month takes no entries, by any way in", async () => {
  await accountant.goto("/accountant/cash-book");
  const entry = accountant.locator("form", { has: accountant.locator("#description") });
  await entry.locator("#description").fill("Forgotten receipt");
  await entry.locator('[name="direction"]').selectOption("in");
  await entry.locator('[name="amount"]').fill("10");
  await entry.locator('[name="entry_date"]').fill(`${P}-20`);
  await entry.getByRole("button").click();
  await expect(accountant.getByText(/That month is closed/)).toBeVisible();
  await accountant.goto(`/invoices/${inv.Dua}`);
  await accountant.locator("#kind").selectOption("charge");
  await accountant.fill("#amount", "50");
  await accountant.fill("#effective_on", `${P}-20`);
  await accountant.fill("#reason", "Lost library book");
  await accountant.getByRole("button", { name: "Save the correction" }).click();
  await expect(accountant.getByText(/That month is closed/)).toBeVisible();
  for (const q of [db`insert into cash_book (school_id, entry_date, description, direction, amount) values (${s.id}, ${`${Q}-20`}, 'x', 'in', 1)`,
    db`insert into payments (school_id, invoice_id, student_id, receipt_no, amount, method, received_at) values (${s.id}, ${ids.Dua}, ${s.student.Dua}, ${`X${s.id}`}, 1, 'cash', ${`${lastDay(P)}T23:59:00+05:00`})`,
    db`update fee_month_versions set note = 'x' where school_id = ${s.id}`]) await expect(q).rejects.toThrow(/is closed|never changed/);
});

test("a transfer verified after the close is dated today, and the settlement shows in its own month", async () => {
  await accountant.goto("/accountant/reconciliation?view=transfers");
  await accountant.getByLabel(/I found this transfer/).check();
  await accountant.getByRole("button", { name: "Confirm and issue receipt" }).click();
  await accountant.waitForURL(/done=/);
  await accountant.goto("/accountant/reconciliation/import");
  await accountant.locator('input[type="file"]').setInputFiles({ name: "settlement.csv", mimeType: "text/csv", buffer: Buffer.from(`reference,amount,fee,settled_on\nSPME${s.id},5000,75,${today}\n`) });
  await accountant.getByRole("button", { name: "Preview matches" }).click();
  await accountant.getByRole("button", { name: "Reconcile exact matches" }).click();
  await expect.poll(async () => (await db`select settled_on::text as d from payment_intents where reference = ${`SPME${s.id}`}`)[0].d).toBe(today);
  await accountant.goto(url);
  expect(await figures(accountant, Object.keys(EXPECTED))).toEqual(EXPECTED);
  await expect(accountant.getByText(/The books show other figures for this month today: Transfers in the bank before they were posted PKR 0, now PKR 800/)).toBeVisible();
  await accountant.goto(`/accountant/month-end/${now}`);
  expect(await figures(accountant, ["opening", "collections", "received_bank", "settled", "settled_before", "gateway_fees", "gateway_net", "unsettled", "closing"])).toEqual({ opening: 15500, collections: -950, received_bank: 800, settled: 5000, settled_before: 5000, gateway_fees: -75, gateway_net: 4925, unsettled: 0, closing: 14550 });
});

test("the approved export has the approved figures, and every total is the sum of its entries", async () => {
  const get = async (q: string) => readSpreadsheet(new Uint8Array(await (await accountant.request.get(`${url}/export${q}`)).body()));
  const [summary, entries, issues] = await get("?version=1");
  const text = summary.rows.map((r) => r.join("|")).join("\n");
  expect(text).toContain("Approved and closed, version 1");
  expect(text).toContain("Close Accountant");
  const total = (label: string) => Number(summary.rows.find((r) => r[0] === label)![1]);
  for (const [label, value] of [["Owed at the end of the month", 15500], ["Collected", -13000], ["Corrections", -400], ["Still with gateways at the end of the month", 5000]] as const) {
    expect(total(label)).toBe(value);
    expect(entries.rows.filter((r) => r[0] === label).reduce((a, r) => a + Number(r[8]), 0)).toBe(value);
  }
  expect(issues.rows.some((r) => r[1] === "Carried forward" && r[6] === "Bank statement arrives next week")).toBe(true);
  expect((await get(""))[0].rows.map((r) => r.join("|")).join("\n")).toContain("DRAFT. Not approved");
});

test("reopening needs a reason, keeps the approved version, and makes a second one", async () => {
  await admin.goto(url);
  await admin.waitForLoadState("networkidle");
  await admin.fill("#reopen", "The damaged desk was left out");
  await admin.getByRole("button", { name: "Reopen", exact: true }).click();
  await admin.getByRole("alertdialog").getByRole("button", { name: "Reopen the month" }).click();
  await expect(admin.getByText(/Reopened\. The approved figures stay/)).toBeVisible();
  await accountant.goto(`/invoices/${inv.Dua}`);
  await accountant.locator("#kind").selectOption("charge");
  await accountant.fill("#amount", "50");
  await accountant.fill("#effective_on", `${P}-20`);
  await accountant.fill("#reason", "Damaged desk");
  await accountant.getByRole("button", { name: "Save the correction" }).click();
  await expect(accountant.getByText("The correction was saved.")).toBeVisible();
  const submit = async () => {
    await accountant.goto(url);
    for (const f of await accountant.locator('input[id^="reason-"]').all()) await f.fill("Waiting for the bank");
    await accountant.getByRole("button", { name: "Send for review" }).click();
    await expect(accountant.getByText(/Sent for review\. The administrator/)).toBeVisible();
  };
  await submit();
  // Something changes between the review and the approval: it can't be approved unseen.
  await db`insert into invoice_adjustments (school_id, invoice_id, student_id, kind, amount, reason, effective_on) values (${s.id}, ${ids.Eman}, ${s.student.Eman}, 'charge', 5, 'Slipped in', ${`${P}-21`})`;
  await db`update invoices set amount = amount + 5 where id = ${ids.Eman}`;
  await admin.goto(url);
  await expect(admin.getByText(/books changed after this month was sent/)).toBeVisible();
  await expect(admin.getByRole("button", { name: "Approve and close" })).toBeDisabled();
  await admin.fill("#return", "Please check the new charge");
  await admin.getByRole("button", { name: "Return to the accountant" }).click();
  await admin.waitForURL(/done=returned/);
  await submit();
  await admin.goto(url);
  await admin.waitForLoadState("networkidle");
  await admin.getByRole("button", { name: "Approve and close" }).click();
  await admin.getByRole("alertdialog").getByRole("button", { name: "Approve and close" }).click();
  await admin.waitForURL(/done=approved/);
  expect(await figure(admin, "closing")).toBe(15555);
  await expect(admin.getByText(/From version 1 to 2: .*Owed at the end of the month PKR 15,500 became PKR 15,555/)).toBeVisible();
  await admin.goto(`${url}?version=1`);
  expect(await figures(admin, Object.keys(EXPECTED))).toEqual(EXPECTED);
});

test("another school sees only its own month, and families see none", async ({ browser }) => {
  const other = await testSchool("month-other", [[5, ["A"], 30]]), page = await newPage(browser, other.admin.email);
  await page.goto(url);
  expect(await figures(page, ["opening", "closing", "collections"])).toEqual({ opening: 0, closing: 0, collections: 0 });
  expect((await page.request.get(`${url}/export?version=1`)).status()).toBe(404);
  const parent = await newPage(browser, "parent@cedar.edu.pk");
  await parent.goto(url);
  expect(parent.url()).not.toContain("month-end");
  await page.close(); await parent.close();
});
