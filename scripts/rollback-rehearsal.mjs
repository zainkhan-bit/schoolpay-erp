// Rehearses a release that goes wrong: the schema moves forward, the new version fails, and the previous version has to work again on the new schema.
//   node scripts/rollback-rehearsal.mjs <folder with the previous release, built>     (this folder needs `npm run build:e2e` as well)
// Everything runs on a disposable local database. docs/RELEASES_AND_RECOVERY.md, "Rolling back".
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import postgres from "postgres";

const previous = resolve(process.argv[2] ?? ""), here = resolve("."), server = process.env.TEST_DATABASE_URL ?? "postgres://schoolpay:schoolpay@localhost:5432/postgres";
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(server) || !existsSync(`${previous}/.next/standalone/server.js`)) throw new Error("Needs a local PostgreSQL and the built previous release");
const name = "schoolpay_rollback", port = 3170, site = `http://localhost:${port}`, owner = server.replace(/\/[^/]*$/, `/${name}`), appUrl = owner.replace(/\/\/[^@]+@/, "//schoolpay_app:local-tests-only@");
const settings = Object.fromEntries(readFileSync("scripts/e2e.env", "utf8").split("\n").filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^'|'$/g, "")]));
const admin = postgres(server, { max: 1, onnotice: () => {} });
const tool = (cwd, ...args) => execFileSync("npx", ["tsx", "scripts/db.ts", ...args], { cwd, env: { ...process.env, DATABASE_URL: owner, DB_SCHEMA: "" }, stdio: ["ignore", "pipe", "inherit"] }).toString().trim().split("\n").at(-1);
const say = (step, detail = "") => console.log(`${step}${detail && `: ${detail}`}`);
const must = (ok, what) => { if (!ok) throw new Error(`Not as expected: ${what}`); };
let app;
async function start(dir, env = {}) {
  if (!existsSync(`${dir}/.next/standalone/.next/static`)) cpSync(`${dir}/.next/static`, `${dir}/.next/standalone/.next/static`, { recursive: true });
  app = spawn("node", [".next/standalone/server.js"], { cwd: dir, env: { ...process.env, ...settings, DATABASE_URL: appUrl, DB_SCHEMA: "", PORT: String(port), HOSTNAME: "127.0.0.1", NODE_ENV: "production", ...env }, stdio: "ignore" });
  for (let i = 0; i < 200; i++) { const s = await fetch(`${site}/api/health`).then((r) => r.status, () => 0); if (s) return s; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error("The app did not start");
}
const stop = () => new Promise((r) => { app.once("exit", r); app.kill(); });
const browser = await chromium.launch();
async function signIn(email) {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${site}/login`, { waitUntil: "networkidle" });
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', "SchoolPay#2026");
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 10_000 }).catch(async (e) => { throw new Error(`Sign-in stays on ${page.url()}: ${(await page.locator("main").innerText()).slice(0, 200)}`, { cause: e }); });
  return page;
}
/** What a school needs on the first morning after a rollback. */
async function works(label) {
  const page = await signIn("accounts@cedar.edu.pk"), db = postgres(owner, { max: 1, onnotice: () => {} });
  try {
    const [due] = await db`select i.id, i.invoice_no, i.student_id, s.guardian_id from invoices i join students s on s.id = i.student_id where i.school_id = 1 and i.status = 'unpaid' and i.amount - i.discount > 200 and s.guardian_id is not null order by random() limit 1`;
    await page.goto(`${site}/accountant/invoices`);
    await page.getByText("Receivables queue").first().waitFor({ timeout: 10_000 });
    await page.goto(`${site}/accountant/collect?family=${due.guardian_id}&student=${due.student_id}`);
    await page.fill('input[name="amount"]', "100");
    await page.click('button:has-text("Record payment")');
    await page.waitForURL(/receipts/, { timeout: 15_000 });
    const [paid] = await db`select receipt_no, amount::int from payments where student_id = ${due.student_id} order by id desc limit 1`;
    must(paid?.amount === 100, `${label}: payment ${JSON.stringify(paid)}`);
    await page.getByText(paid.receipt_no).first().waitFor({ timeout: 10_000 });
    say(`  ${label}`, `signed in, opened invoices, took PKR 100, opened ${paid.receipt_no}`);
    return paid.receipt_no;
  } finally { await page.context().close(); await db.end(); }
}

try {
  await admin.unsafe(`drop database if exists ${name} with (force)`);
  await admin.unsafe(`create database ${name}`);
  tool(previous, "migrate");
  tool(previous, "seed");
  await admin.unsafe("alter role schoolpay_app login bypassrls password 'local-tests-only'");
  // How the live database was set up by hand before the release.
  const rights = postgres(owner, { max: 1 });
  await rights.unsafe("grant usage on schema public to schoolpay_app; grant select, insert, update, delete on all tables in schema public to schoolpay_app; grant usage, select on all sequences in schema public to schoolpay_app; grant execute on all functions in schema public to schoolpay_app");
  await rights.end();
  must(await start(previous) === 200, "previous release healthy");
  await works("previous release, old schema");

  let at = performance.now();
  say("baseline", tool(here, "baseline", "--through", "0038"));
  say("migrations", `${tool(here, "migrate")} in ${Math.round(performance.now() - at)} ms, while the previous release was running`);
  await works("previous release, new schema");

  await stop();
  must(await start(here, { DATABASE_URL: appUrl.replace("local-tests-only", "wrong") }) === 503, "a broken release reports it");
  say("broken release", "/api/health answers 503, so the smoke test stops it");
  at = performance.now();
  await stop();
  must(await start(previous) === 200, "previous release after the rollback");
  await (await fetch(`${site}/login`)).text();
  say("rollback", `the previous release served pages again after ${Math.round(performance.now() - at)} ms`);
  await works("previous release after rollback");

  await stop();
  must(await start(here) === 200, "new release healthy");
  await admin.unsafe("alter role schoolpay_app nobypassrls");
  const receipt = await works("new release with isolation enforced");

  // The one thing that has to be undone by hand: a release from before the isolation work sends no school with its statements.
  await stop();
  await start(previous);
  must(await signIn("accounts@cedar.edu.pk").then(() => false, () => true), "a release without isolation fails closed");
  say("rollback after isolation was switched on", "nobody can sign in on the previous release, and no data is shown");
  at = performance.now();
  await admin.unsafe("alter role schoolpay_app bypassrls");
  await stop();
  await start(previous);
  await works("previous release after 'alter role schoolpay_app bypassrls'");
  say("rollback", `${Math.round(performance.now() - at)} ms from that statement to a finished payment`);

  // Documents sent while the previous release runs still wait for the scan.
  const db = postgres(owner, { max: 1, onnotice: () => {} }), page = await signIn("parent@cedar.edu.pk");
  await page.goto(`${site}/support/new`);
  await page.getByLabel("Category").selectOption("general");
  await page.getByLabel("Subject").fill("Rollback rehearsal");
  await page.getByLabel("Description").fill("A file sent while the previous release was running.");
  await page.setInputFiles('input[type="file"]', { name: "during.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") });
  await Promise.all([page.waitForURL(/created=1/), page.click('button:has-text("Submit ticket")')]);
  const [file] = await db`select u.status, a.data is null as moved from support_attachments a join uploads u on u.id = a.upload_id where a.name = 'during.pdf'`;
  must(file?.status === "pending" && file.moved, "the upload is in quarantine");
  await stop();
  await admin.unsafe("alter role schoolpay_app nobypassrls");
  must(await start(here) === 200, "forward again");
  await works("new release again");
  const [books] = await db`select (select count(*)::int from payments where receipt_no = ${receipt}) as kept, (select count(*)::int from invoices i where i.paid <> (select coalesce(sum(amount), 0) from payments p where p.invoice_id = i.id and p.status = 'completed') and exists (select 1 from payments p where p.invoice_id = i.id and p.received_at > now() - interval '10 minutes')) as wrong,
    (select count(*)::int - count(distinct receipt_no)::int from payments where school_id = 1) as repeated`;
  must(books.kept === 1 && !books.wrong && !books.repeated, JSON.stringify(books));
  say("books", "every payment taken before, during and after the rollbacks is there once, and invoices agree with their payments");
  await db.end();
} finally {
  app?.kill();
  await browser.close();
  await admin.unsafe(`drop database if exists ${name} with (force)`);
  await admin.unsafe("alter role schoolpay_app nobypassrls");
  await admin.end();
}
