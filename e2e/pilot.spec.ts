/**
 * One school from its old spreadsheet to its first closed month, through its normal screens: import, first invoice run, a counter
 * payment, an online payment, reconciliation, month-end close, export, backup and a look at the restored copy.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test, type Browser, type Page } from "@playwright/test";
import postgres from "postgres";
import { addMonths } from "../src/lib/month-close-core";
import { readSpreadsheet, writeXlsx } from "../src/lib/spreadsheet";
import { signIn } from "./helpers";
import { onlineSchool, openHostedPage, sim, SIMULATOR, type OnlineSchool } from "./online-school";
import { db, testSchool, today } from "./test-school";

test.skip(!SIMULATOR, "Needs the payment simulator (npm run payments:simulator)");
test.describe.configure({ mode: "serial" });
let s: OnlineSchool, admin: Page, accountant: Page, parent: Page, counterReceipt = "", onlineReceipt = "", exported = "";
const closed = addMonths(today.slice(0, 7), -1), monthUrl = `/accountant/month-end/${closed}`;
const newPage = async (browser: Browser, email: string) => { const p = await (await browser.newContext()).newPage(); await signIn(p, email); return p; };
const EXPECTED = { opening: 0, brought: 4500, fees: 21000, collections: -7000, closing: 18500, received_cash: 4000, received_online: 3000, gateway_in: 3000, settled: 3000, gateway_fees: -45, gateway_net: 2955, unsettled: 0 };
const figures = async (page: Page) => Object.fromEntries(await Promise.all(Object.keys(EXPECTED).map(async (l) => [l, Number((await page.locator(`tr[data-line="${l}"] td`).last().innerText()).replace(/[^\d.-]/g, ""))])));

test.beforeAll(async ({ browser }) => {
  s = await onlineSchool("pilot");
  [admin, accountant, parent] = [await newPage(browser, s.admin.email), await newPage(browser, s.accountant.email), await newPage(browser, s.parent.email)];
});

test("the school's spreadsheet becomes students, fees and balances", async () => {
  await admin.goto("/move-from-excel");
  const bytes = writeXlsx([
    { name: "Students", rows: [["GR No", "Name", "Gender", "DOB", "Class", "Section", "Father name", "Mobile", "Arrears"], ["P-1", "Pilot One", "F", "12/04/2015", "Grade 5", "A", "Sana Parent", "0300 1234567", "3,000"], ["P-2", "Pilot Two", "M", "01/02/2014", "Grade 6", "A", "Sana Parent", "0300 1234567", ""], ["P-3", "Pilot Three", "M", "09/09/2015", "Grade 5", "A", "Khalid Raza", "0333 7654321", "1,500"]] },
    { name: "Fees", rows: [["Class", "Fee name", "Amount", "How often"], ["Grade 5", "Tuition fee", 5000, "Monthly"], ["Grade 6", "Tuition fee", 6000, "Monthly"]] }]);
  await admin.locator('input[type="file"]').setInputFiles({ name: "pilot.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(bytes) });
  await admin.getByRole("button", { name: "Upload and check" }).click();
  await admin.getByRole("button", { name: "Save and continue" }).click();
  await admin.getByLabel("Section for GRADE 6 · A", { exact: true }).selectOption("new");
  await admin.getByRole("button", { name: "Save and check the lines" }).click();
  await admin.waitForURL(/step=rows/);
  const id = admin.url().match(/excel\/(\d+)/)![1];
  await accountant.goto(`/move-from-excel/${id}?step=cutover`);
  await accountant.fill("#cutover_on", today);
  await accountant.fill("#source_total", "4500");
  await accountant.getByLabel(/I compared this total/).check();
  await accountant.getByRole("button", { name: "Approve the cutover" }).click();
  await accountant.waitForLoadState("networkidle");
  await accountant.getByRole("button", { name: "Start the import" }).click();
  await expect(accountant.getByText("The imported balances agree with the approved total.")).toBeVisible();
});

test("the first invoice run bills every student once", async () => {
  await accountant.goto("/accountant/invoices");
  await accountant.getByRole("button", { name: "Generate invoices" }).click();
  await accountant.waitForURL(/generated=4/);
  await accountant.goto("/accountant/invoices");
  await accountant.getByRole("button", { name: "Generate invoices" }).click();
  await accountant.waitForURL(/error=exists/);
});

test("one family pays at the counter, another pays online, and the settlement report is matched", async () => {
  const [three] = await db<{ id: number; guardian_id: number }[]>`select id, guardian_id from students where school_id = ${s.id} and admission_no = 'P-3'`;
  await accountant.goto(`/accountant/collect?family=${three.guardian_id}&student=${three.id}`);
  await accountant.selectOption("#student_id", String(three.id));
  await accountant.fill("#amount", "4000");
  await accountant.selectOption("#method", "cash");
  await Promise.all([accountant.waitForURL(/\/receipts\/RCPT-\d+\?new=1/), accountant.click('button:has-text("Record payment")')]);
  counterReceipt = accountant.url().match(/RCPT-\d+/)![0];
  // The parent's existing login shows the imported child, with the balance the school brought along.
  const [ob] = await db<{ invoice_no: string }[]>`select i.invoice_no from invoices i join students x on x.id = i.student_id where x.school_id = ${s.id} and x.admission_no = 'P-1' and i.kind = 'opening'`;
  const reference = await openHostedPage(parent, ob.invoice_no);
  await parent.click('button:has-text("Pay now")');
  await expect(parent.getByRole("heading", { name: "Payment received" })).toBeVisible({ timeout: 30_000 });
  await sim("notify", { reference }); // the provider tells us again
  onlineReceipt = (await db<{ r: string }[]>`select p.receipt_no as r from payments p join payment_intents a on a.payment_id = p.id where a.reference = ${reference}`)[0].r;
  await accountant.goto("/accountant/reconciliation/import");
  await accountant.locator('input[type="file"]').setInputFiles({ name: "report.csv", mimeType: "text/csv", buffer: Buffer.from(`reference,amount,fee,settled_on\n${reference},3000,45,${today}\n`) });
  await accountant.getByRole("button", { name: "Preview matches" }).click();
  await accountant.getByRole("button", { name: "Reconcile exact matches" }).click();
  await expect.poll(async () => (await db`select reconciled from payments where receipt_no = ${onlineReceipt}`)[0].reconciled).toBe(true);
});

test("the month ends, the accountant prepares it, the administrator closes it, and it is exported", async () => {
  // Only the calendar is moved here: everything that happened today happened on the last day of the previous month.
  const days = Number(today.slice(8));
  await db.begin(async (tx) => {
    for (const t of ["invoices", "payments", "cash_book"]) await tx`alter table ${tx(t)} disable trigger user`;
    await tx`update invoices set issued_on = issued_on - ${days}::int, due_on = due_on - ${days}::int where school_id = ${s.id}`;
    await tx`update payments set received_at = received_at - make_interval(days => ${days}) where school_id = ${s.id}`;
    await tx`update cash_book set entry_date = entry_date - ${days}::int where school_id = ${s.id}`;
    await tx`update payment_intents set created_at = created_at - make_interval(days => ${days}), sent_at = sent_at - make_interval(days => ${days}), confirmed_at = confirmed_at - make_interval(days => ${days}), settled_on = settled_on - ${days}::int where school_id = ${s.id}`;
    for (const t of ["invoices", "payments", "cash_book"]) await tx`alter table ${tx(t)} enable trigger user`;
  });
  await accountant.goto(monthUrl);
  expect(await figures(accountant)).toEqual(EXPECTED);
  await expect(accountant.getByText("Nothing is open.", { exact: true })).toBeVisible();
  await accountant.getByRole("button", { name: "Send for review" }).click();
  await accountant.waitForURL(/done=submitted/);
  await admin.goto(monthUrl);
  await admin.waitForLoadState("networkidle");
  await admin.getByRole("button", { name: "Approve and close" }).click();
  await admin.getByRole("alertdialog").getByRole("button", { name: "Approve and close" }).click();
  await admin.waitForURL(/done=approved/);
  const read = readSpreadsheet(new Uint8Array(await (await accountant.request.get(`${monthUrl}/export?version=1`)).body()));
  exported = JSON.stringify(read[0].rows);
  expect(exported).toContain("Approved and closed, version 1");
  expect(read[0].rows.find((r) => r[0] === "Owed at the end of the month")![1]).toBe("18500");
});

test("another school can't reach any of it", async ({ browser }) => {
  const other = await testSchool("pilot-other", [[5, ["A"], 30]]), page = await newPage(browser, other.admin.email);
  const [one] = await db<{ id: number; no: string }[]>`select x.id, i.invoice_no as no from students x join invoices i on i.student_id = x.id where x.school_id = ${s.id} and x.admission_no = 'P-1' limit 1`;
  for (const path of [`/admin/students/${one.id}`, `/invoices/${one.no}`, `/receipts/${onlineReceipt}`, "/move-from-excel/999999"]) expect([path, await (await page.goto(path))!.text().then((t) => /Pilot One|Sana Parent/.test(t))]).toEqual([path, false]);
  expect((await page.request.get(`${monthUrl}/export?version=1`)).status()).toBe(404);
  await page.close();
});

test("the closed month survives a backup and a restore into another database", async ({ browser }) => {
  test.setTimeout(150_000);
  const url = new URL(process.env.DATABASE_URL!), port = Number(new URL(process.env.E2E_BASE_URL!).port) + 500, stage = `schoolpay_restore_pilot_${port}`, dir = mkdtempSync(join(tmpdir(), "pilot-"));
  const staging = new URL(url); staging.pathname = `/${stage}`;
  const server = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  let app: ChildProcess | undefined;
  try {
    await server.unsafe(`drop database if exists ${stage} with (force)`);
    await server.unsafe(`create database ${stage}`);
    const env = { ...process.env, BACKUP_STAGING_URL: staging.href, BACKUP_PRIVATE_DIR: dir, BACKUP_KEY_HEX: randomBytes(32).toString("hex"), DB_SCHEMA: "" }, work = () => promisify(execFile)("npx", ["tsx", "scripts/backup-worker.ts"], { env });
    const [{ id }] = await db<{ id: number }[]>`insert into tenant_backups (school_id) values (${s.id}) returning id`;
    await work();
    expect((await db`select status from tenant_backups where id = ${id}`)[0].status).toBe("verified");
    const [owner] = await db<{ id: number }[]>`select id from users where role = 'super_admin' order by id limit 1`;
    const [{ id: ask }] = await db<{ id: number }[]>`insert into restore_requests (school_id, backup_at, backup_id, reason, status, requested_by, approved_by) values (${s.id}, now(), ${id}, 'Pilot rehearsal', 'approved', ${s.admin.id}, ${owner.id}) returning id`;
    await work();
    const [done] = await db<{ status: string; staging_schema: string }[]>`select status, staging_schema from restore_requests where id = ${ask}`;
    expect(done.status).toBe("completed");
    // The same release, on the restored copy, as the restricted role.
    const role = new URL(process.env.APP_DATABASE_URL!); role.pathname = `/${stage}`;
    app = spawn("node", [".next/standalone/server.js"], { env: { ...process.env, DATABASE_URL: role.href, DB_SCHEMA: done.staging_schema, PORT: String(port), HOSTNAME: "127.0.0.1", NODE_ENV: "production" }, stdio: "ignore" });
    const base = `http://localhost:${port}`;
    await expect.poll(async () => fetch(`${base}/api/health`).then((r) => r.status, () => 0), { timeout: 30_000 }).toBe(200);
    const page = await (await browser.newContext({ baseURL: base })).newPage();
    await signIn(page, s.accountant.email);
    await page.goto(monthUrl);
    expect(await figures(page)).toEqual(EXPECTED);
    const copy = readSpreadsheet(new Uint8Array(await (await page.request.get(`${monthUrl}/export?version=1`)).body()));
    expect(JSON.stringify(copy[0].rows)).toBe(exported);
    for (const r of [counterReceipt, onlineReceipt]) { await page.goto(`/receipts/${r}`); await expect(page.getByText(r).first()).toBeVisible(); }
    // Fee collection can go on in the copy, with a receipt number nobody has used.
    const [two] = await db<{ id: number; guardian_id: number }[]>`select id, guardian_id from students where school_id = ${s.id} and admission_no = 'P-2'`;
    await page.goto(`/accountant/collect?family=${two.guardian_id}&student=${two.id}`);
    await page.selectOption("#student_id", String(two.id));
    await page.fill("#amount", "6000");
    await page.selectOption("#method", "cash");
    await Promise.all([page.waitForURL(/\/receipts\/RCPT-\d+\?new=1/), page.click('button:has-text("Record payment")')]);
    expect((await db`select 1 from payments where school_id = ${s.id} and receipt_no = ${page.url().match(/RCPT-\d+/)![0]}`).length).toBe(0);
    await page.close();
  } finally {
    app?.kill();
    await new Promise((r) => setTimeout(r, 300));
    await server.unsafe(`drop database if exists ${stage} with (force)`);
    await server.end();
    rmSync(dir, { recursive: true, force: true });
  }
  // The live school was only read.
  await accountant.goto(monthUrl);
  expect(await figures(accountant)).toEqual(EXPECTED);
});
