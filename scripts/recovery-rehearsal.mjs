// Rehearses the loss of a school: backup, a payment after the backup, restore, and people working on the restored copy.
//   npm run build:e2e, then DATABASE_URL=<owner, local database with demo or load data> node scripts/recovery-rehearsal.mjs
// Works on a copy of that database and removes it again. docs/RELEASES_AND_RECOVERY.md, "Restoring".
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import postgres from "postgres";

const given = process.env.DATABASE_URL ?? "", server = given.replace(/\/[^/]*$/, "/postgres"), template = given.split("/").at(-1);
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(given)) throw new Error("Needs a local database");
const port = 3171, site = `http://localhost:${port}`, urlOf = (name) => server.replace(/\/postgres$/, `/${name}`), asApp = (url) => url.replace(/\/\/[^@]+@/, "//schoolpay_app:local-tests-only@");
const lost = "schoolpay_recovery_source", stage = "schoolpay_restore_rehearsal", folder = mkdtempSync(join(tmpdir(), "schoolpay-backup-"));
const settings = Object.fromEntries(readFileSync("scripts/e2e.env", "utf8").split("\n").filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^'|'$/g, "")]));
const admin = postgres(server, { max: 1, onnotice: () => {} });
const must = (ok, what) => { if (!ok) throw new Error(`Not as expected: ${what}`); };
const worker = () => execFileSync("npx", ["tsx", "scripts/backup-worker.ts"], { env: { ...process.env, DATABASE_URL: urlOf(lost), DB_SCHEMA: "", BACKUP_STAGING_URL: urlOf(stage), BACKUP_PRIVATE_DIR: folder, BACKUP_KEY_HEX: "ab".repeat(32) }, stdio: ["ignore", "pipe", "inherit"] }).toString().trim();
const seconds = (from) => `${((performance.now() - from) / 1000).toFixed(1)} s`;
const pdf = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF");
let app, browser, source;
try {
  for (const name of [lost, stage]) await admin.unsafe(`drop database if exists ${name} with (force)`);
  await admin.unsafe(`create database ${lost} template ${template}`);
  await admin.unsafe(`create database ${stage}`);
  await admin.unsafe("alter role schoolpay_app login nobypassrls password 'local-tests-only'");
  source = postgres(urlOf(lost), { max: 1, onnotice: () => {} });
  // A document that was scanned before the loss.
  const [ticket] = await source`select id from support_tickets where school_id = 1 order by id limit 1`;
  const [doc] = await source`insert into support_attachments (ticket_id, name, data) values (${ticket.id}, 'kept.pdf', ${pdf}) returning id, upload_id`;
  await source`update uploads set status = 'clean' where id = ${doc.upload_id}`;
  const [size] = await source`select (select count(*)::int from students where school_id = 1) as students, (select count(*)::int from invoices where school_id = 1) as invoices, (select count(*)::int from payments where school_id = 1) as payments`;

  let at = performance.now();
  const [backup] = await source`insert into tenant_backups (school_id) values (1) returning id`;
  worker();
  const [made] = await source`select status, storage_ref, captured_at, totals from tenant_backups where id = ${backup.id}`;
  must(made.status === "verified", "the backup is verified");
  console.log(`backup: ${JSON.stringify(size)}, ${Math.round(statSync(join(folder, made.storage_ref)).size / 1024)} kB, made and proved in ${seconds(at)}`);

  // Money that arrives after the backup is what a recovery without point-in-time copies loses.
  const [bill] = await source`select id, student_id from invoices where school_id = 1 and status = 'unpaid' and amount - discount > 500 order by id limit 1`;
  await source`insert into payments (school_id, invoice_id, student_id, receipt_no, amount, method) values (1, ${bill.id}, ${bill.student_id}, 'RCPT-990001', 100, 'cash')`;
  const print = async () => (await source`select md5(string_agg(p::text, '' order by id)) as payments, (select md5(string_agg(i::text, '' order by id)) from invoices i) as invoices from payments p`)[0];
  const before = await print();

  at = performance.now();
  const people = await source`select id from users where role in ('school_admin','super_admin') and (school_id = 1 or school_id is null) order by school_id nulls last limit 2`;
  await source`insert into restore_requests (school_id, backup_at, backup_id, requested_by, approved_by, approved_at, status, reason) values (1, ${made.captured_at}, ${backup.id}, ${people[0].id}, ${people[1].id}, now(), 'approved', 'Recovery rehearsal')`;
  worker();
  const [restored] = await source`select status, staging_schema, totals from restore_requests order by id desc limit 1`;
  must(restored.status === "completed" && JSON.stringify(restored.totals) === JSON.stringify(made.totals), "the restored figures are the backup's");
  must(JSON.stringify(await print()) === JSON.stringify(before), "the source is unchanged");
  console.log(`restore: every figure equal, source unchanged, ${seconds(at)}`);

  cpSync(".next/static", ".next/standalone/.next/static", { recursive: true });
  app = spawn("node", [".next/standalone/server.js"], { env: { ...process.env, ...settings, DATABASE_URL: asApp(urlOf(stage)), DB_SCHEMA: restored.staging_schema, PORT: String(port), HOSTNAME: "127.0.0.1", NODE_ENV: "production" }, stdio: "ignore" });
  for (let i = 0; ; i++) { if ((await fetch(`${site}/api/health`).then((r) => r.status, () => 0)) === 200) break; must(i < 200, "the app starts on the restored copy"); await new Promise((r) => setTimeout(r, 100)); }
  browser = await chromium.launch();
  const page = await browser.newPage(); page.setDefaultTimeout(12_000);
  const copy = postgres(urlOf(stage), { max: 1, connection: { search_path: `${restored.staging_schema},public` } });
  await page.goto(`${site}/login`, { waitUntil: "networkidle" });
  await page.fill('input[name="email"]', "accounts@cedar.edu.pk");
  await page.fill('input[name="password"]', "SchoolPay#2026");
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 15_000 });
  const [old] = await copy`select p.receipt_no, i.invoice_no from payments p join invoices i on i.id = p.invoice_id where p.status = 'completed' order by p.id desc limit 1`;
  await page.goto(`${site}/invoices/${old.invoice_no}`);
  await page.getByText(old.invoice_no).first().waitFor();
  await page.goto(`${site}/receipts/${old.receipt_no}`);
  await page.getByText(old.receipt_no).first().waitFor();
  const [open] = await copy`select i.student_id, s.guardian_id from invoices i join students s on s.id = i.student_id where i.id = ${bill.id}`;
  await page.goto(`${site}/accountant/collect?family=${open.guardian_id}&student=${open.student_id}`);
  await page.fill('input[name="amount"]', "100");
  await page.click('button:has-text("Record payment")');
  await page.waitForURL(/receipts/);
  const [again] = await copy`select receipt_no, amount::int from payments order by id desc limit 1`;
  must(again.amount === 100 && Number(again.receipt_no.replace(/\D/g, "")) > Number(old.receipt_no.replace(/\D/g, "")), "the missing payment is entered with a new receipt number");
  await page.goto(`${site}/login`);
  await page.context().clearCookies();
  await page.goto(`${site}/login`, { waitUntil: "networkidle" });
  await page.fill('input[name="email"]', "admin@cedar.edu.pk");
  await page.fill('input[name="password"]', "SchoolPay#2026");
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 15_000 });
  const file = await page.request.get(`${site}/support/${ticket.id}/files/${doc.id}`);
  must(file.status() === 200 && createHash("md5").update(await file.body()).digest("hex") === createHash("md5").update(pdf).digest("hex"), `the document opens unchanged (${file.status()})`);
  await copy.end();
  console.log(`working again: opened invoice ${old.invoice_no}, receipt ${old.receipt_no} and a document, and entered the lost payment as ${again.receipt_no}. From the approved request until then: ${seconds(at)}`);
} finally {
  app?.kill();
  await browser?.close();
  await source?.end();
  for (const name of [lost, stage]) await admin.unsafe(`drop database if exists ${name} with (force)`);
  await admin.end();
  rmSync(folder, { recursive: true, force: true });
}
