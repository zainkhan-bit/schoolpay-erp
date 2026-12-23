// Restores the newest backup of every school into a separate database, opens the copy with the app and works in it as staff would.
// Runs in .github/workflows/restore-drill.yml with the real backups. The live database is only read, until the drill's date is noted there.
//   Needs the backup worker's settings and a built app (npm run build).
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import bcrypt from "bcryptjs";
import postgres from "postgres";
import { signIn } from "./monitor-visitor.mjs";

const stageUrl = process.env.BACKUP_STAGING_URL ?? "", port = 3172, site = `http://localhost:${port}`, started = performance.now();
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(stageUrl)) throw new Error("The staging database has to be on this machine");
const must = (ok, what) => { if (!ok) throw new Error(`Not as expected: ${what}`); }, seconds = () => `${((performance.now() - started) / 1000).toFixed(1)} s`;
const folder = mkdtempSync(join(tmpdir(), "schoolpay-drill-")), report = join(folder, "report.json"), sha = (v) => createHash("sha256").update(v).digest("hex");
const appPassword = randomBytes(18).toString("hex"), stage = postgres(stageUrl, { max: 1, onnotice: () => {} });

/** The app on one restored school. Nothing leaves it: no mail, no provider, no live payments, because it gets none of those settings. */
async function open(schema, work) {
  const { PATH, HOME } = process.env;
  const app = spawn("node", [".next/standalone/server.js"], { stdio: "ignore", env: { PATH, HOME, NODE_ENV: "production", HOSTNAME: "127.0.0.1", PORT: String(port), APP_URL: site, DB_SCHEMA: schema, DATABASE_URL: stageUrl.replace(/\/\/[^@]+@/, `//schoolpay_app:${appPassword}@`) } });
  try {
    for (let i = 0; ; i++) { if ((await fetch(`${site}/api/health`).then((r) => r.status, () => 0)) === 200) break; must(i < 200, "the app starts on the restored copy"); await new Promise((r) => setTimeout(r, 100)); }
    await work();
  } finally { app.kill(); await new Promise((r) => (app.exitCode === null && app.signalCode === null ? app.once("exit", r) : r())); }
}

try {
  if (!(await stage`select 1 from pg_roles where rolname = 'schoolpay_app'`).length) await stage.unsafe("create role schoolpay_app");
  await stage.unsafe(`alter role schoolpay_app login nobypassrls password '${appPassword}'`);
  execFileSync("npx", ["tsx", "scripts/backup-worker.ts", "--drill"], { env: { ...process.env, DRILL_REPORT: report }, stdio: "inherit" });
  const copies = JSON.parse(readFileSync(report, "utf8"));
  console.log(`Restored: ${copies.length} schools, ${seconds()}`);

  // Of all restored schools, one with an invoice and a receipt, and one with a document whose scan found it clean.
  let money, paper;
  for (const c of copies) {
    const at = (t) => stage(`${c.schema}.${t}`);
    if (!money) { const [m] = await stage`select i.invoice_no, p.receipt_no from ${at("payments")} p join ${at("invoices")} i on i.id = p.invoice_id where p.status = 'completed' order by p.id desc limit 1`; if (m) money = { ...c, ...m }; }
    if (!paper) {
      const [d] = await stage`select '/support/' || a.ticket_id || '/files/' || a.id as path, f.data from ${at("support_attachments")} a join ${at("uploads")} u on u.id = a.upload_id join ${at("upload_files")} f on f.upload_id = u.id where u.status = 'clean'
        union all select '/admin/admissions/' || p.ref_no || '/files/' || a.id, f.data from ${at("application_files")} a join ${at("applications")} p on p.id = a.application_id join ${at("uploads")} u on u.id = a.upload_id join ${at("upload_files")} f on f.upload_id = u.id where u.status = 'clean' limit 1`;
      if (d) paper = { ...c, ...d };
    }
  }
  must(money, "a restored school has a payment");
  must(paper, "a restored school has a clean document");
  cpSync(".next/static", ".next/standalone/.next/static", { recursive: true });
  const password = randomBytes(18).toString("base64url"), email = "drill@restore.invalid", hash = await bcrypt.hash(password, 10);
  for (const schema of new Set([money.schema, paper.schema])) {
    const { school } = copies.find((c) => c.schema === schema);
    // An administrator who exists only in this copy, so no person's account is touched.
    await stage`insert into ${stage(`${schema}.users`)} (school_id, email, password_hash, name, role, onboarded_at, activated_at) values (${school}, ${email}, ${hash}, 'Restore drill', 'school_admin', now(), now())`;
    await open(schema, async () => {
      const staff = await signIn({ url: site, timeout: 30_000 }, "admin", password, email);
      if (schema === money.schema) for (const [kind, path, no] of [["invoice", "invoices", money.invoice_no], ["receipt", "receipts", money.receipt_no]]) {
        const page = await staff(`/${path}/${no}`);
        must(page.status === 200 && page.path === `/${path}/${no}` && page.text.includes(no), `the restored ${kind} opens (${page.status})`);
      }
      if (schema === paper.schema) { const file = await staff(paper.path, { raw: true }); must(file.status === 200 && sha(file.bytes) === sha(paper.data), `the restored document opens unchanged (${file.status})`); }
    });
  }
  console.log(`Opened in the app: an invoice, its receipt and a document with the same checksum. From the start until then: ${seconds()}`);

  const source = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {}, connection: { search_path: `${process.env.DB_SCHEMA || "public"},public` } });
  for (const c of copies) await source`insert into restore_requests (school_id, backup_at, backup_id, reason, status, started_at, completed_at, worker_note)
    values (${c.school}, ${c.captured}, ${c.backup}, 'Automatic restore drill', 'completed', now(), now(), 'Restored, compared and removed again')`;
  await source.end();
  console.log(`Noted for ${copies.length} schools`);
} finally {
  if (process.env.KEEP_COPIES !== "1") for (const { nspname } of await stage`select nspname from pg_namespace where nspname ~ '^sp_recovery_[a-f0-9]{32}$'`) await stage`drop schema ${stage(nspname)} cascade`;
  await stage.end();
  rmSync(folder, { recursive: true, force: true });
}
