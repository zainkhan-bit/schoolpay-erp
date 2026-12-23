/** The restore drill on disposable databases: back up one school, restore it somewhere else, compare the money, and leave the source alone. */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { notBackedUp, schoolBackupScope } from "../../scripts/backup-scope";
import { migrate } from "../../scripts/migrations";
import { differences, recoveryTotals, type Totals } from "../../scripts/recovery-totals";
import { dropDatabases, freshDatabase } from "./database";

const SCHOOL = 1, run = promisify(execFile);
const dir = mkdtempSync(join(tmpdir(), "schoolpay-drill-")), key = randomBytes(32).toString("hex");
let source: Awaited<ReturnType<typeof freshDatabase>>, staging: typeof source, before: Totals;
const worker = (over: Record<string, string> = {}, ...args: string[]) => run("npx", ["tsx", "scripts/backup-worker.ts", ...args], { env: { ...process.env, DATABASE_URL: source.url, BACKUP_STAGING_URL: staging.url, BACKUP_PRIVATE_DIR: dir, BACKUP_KEY_HEX: key, DB_SCHEMA: "", ...over } })
  .then((r) => ({ code: 0, ...r }), (e: { code: number; stdout: string; stderr: string }) => ({ code: e.code, stdout: e.stdout, stderr: e.stderr }));
/** Every row of every table, except the backup queue itself. */
const everything = async (db: postgres.Sql) => {
  const out: Record<string, string> = {};
  for (const { t } of await db<{ t: string }[]>`select relname as t from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace and relname not in ('tenant_backups', 'restore_requests') order by 1`)
    out[t] = (await db<{ h: string }[]>`select count(*) || ' ' || coalesce(md5(string_agg(md5(x::text), '' order by md5(x::text))), '') as h from ${db(t)} x`)[0].h;
  return out;
};

beforeAll(async () => {
  [source, staging] = await Promise.all([freshDatabase(), freshDatabase("schoolpay_restore_drill")]);
  await migrate(source.db);
  await source.db.unsafe(readFileSync("db/seed.sql", "utf8"));
  const db = source.db;
  // What the demo data lacks: an open transfer with its proof, a provider event, a held exception.
  const [inv] = await db<{ id: number; user_id: number }[]>`select i.id, (select id from users where school_id = ${SCHOOL} and role = 'parent' limit 1) as user_id from invoices i where i.school_id = ${SCHOOL} and i.status = 'unpaid' limit 1`;
  await db`insert into payment_intents (id, school_id, invoice_id, amount, gateway, created_by, mode, reference, method, status) values ('pi_drill', ${SCHOOL}, ${inv.id}, 500, 'Bank transfer', ${inv.user_id}, 'manual', 'DRILL1', 'bank', 'processing')`;
  await db`insert into payment_proofs (intent_id, school_id, name, type, data) values ('pi_drill', ${SCHOOL}, 'slip.png', 'image/png', ${randomBytes(3000)})`;
  await db`insert into payment_webhook_events (provider, event_id, intent_id, signature_ok, payload) values ('jazzcash', 'evt-drill', 'pi_drill', true, '{"a":1}')`;
  await db`insert into payment_exceptions (school_id, intent_id, kind, amount, status, reason) values (${SCHOOL}, 'pi_drill', 'amount_mismatch', 500, 'open', 'drill')`;
  before = await recoveryTotals(db, SCHOOL);
}, 90_000);
afterAll(async () => { await dropDatabases(); rmSync(dir, { recursive: true, force: true }); });

describe("restore drill", () => {
  it("has a backup decision for every table", async () => {
    const tables = await source.db<{ t: string }[]>`select relname as t from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace`;
    expect(tables.map((r) => r.t).filter((t) => !(t in schoolBackupScope) && !(t in notBackedUp))).toEqual([]);
    for (const t of ["student_enrollments", "enrollment_sections", "invoices", "invoice_lines", "payment_intents", "payments", "payment_exceptions", "payment_webhook_events", "payment_proofs", "refunds", "cash_book", "payment_accounts"]) expect(schoolBackupScope).toHaveProperty(t);
  });

  it("backs up a school, restores it elsewhere with the same balances and attachments, and does not touch the source", async () => {
    const db = source.db, intact = await everything(db);
    await db`insert into tenant_backups (school_id) values (${SCHOOL})`;
    expect(await worker()).toMatchObject({ code: 0 });
    const [backup] = await db<{ id: number; status: string; totals: Totals }[]>`select id, status, totals from tenant_backups`;
    expect(backup.status).toBe("verified");
    expect(differences(before, backup.totals)).toEqual([]);

    const [asks, approves] = await db<{ id: number }[]>`select id from users where role in ('school_admin','super_admin') order by role desc, id limit 2`;
    await db`insert into restore_requests (school_id, backup_at, backup_id, reason, status, requested_by, approved_by) values (${SCHOOL}, now(), ${backup.id}, 'Restore drill', 'approved', ${asks.id}, ${approves.id})`;
    // A machine without a lasting staging database leaves the request for one that has it.
    expect(await worker({}, "--no-restore")).toMatchObject({ code: 0 });
    expect((await db`select status from restore_requests`)[0].status).toBe("approved");
    expect(await worker()).toMatchObject({ code: 0 });
    const [done] = await db<{ status: string; staging_schema: string; totals: Totals }[]>`select status, staging_schema, totals from restore_requests`;
    expect(done.status).toBe("completed");

    const copy = postgres(staging.url, { max: 1, connection: { search_path: `${done.staging_schema}, public` } });
    expect(differences(before, await recoveryTotals(copy, SCHOOL))).toEqual([]);
    expect(Number(before["Invoices billed"])).toBeGreaterThan(0);
    // One receipt and one attachment, byte for byte.
    const one = (d: postgres.Sql) => d`select p.receipt_no, p.amount, i.invoice_no, i.paid from payments p join invoices i on i.id = p.invoice_id where p.school_id = ${SCHOOL} order by p.id limit 3`;
    expect([...(await one(copy))].map((r) => ({ ...r, amount: Number(r.amount), paid: Number(r.paid) }))).toEqual([...(await one(db))].map((r) => ({ ...r })));
    const file = async (d: postgres.Sql) => ((await d`select data from upload_files where upload_id = (select upload_id from payment_proofs where intent_id = 'pi_drill')`)[0].data as Buffer).toString("hex");
    expect(await file(copy)).toBe(await file(db));
    expect((await copy`select outcome from payment_webhook_events where event_id = 'evt-drill'`).length).toBe(1);
    // Fee collection can go on: the next numbers don't repeat old ones.
    const [n] = await copy<{ receipt: string; used: string; invoice: string; fee_invoice: string }[]>`select nextval('receipt_no_seq')::text as receipt, (select max(nullif(regexp_replace(receipt_no, '\\D', '', 'g'), '')::bigint) from payments)::text as used, next_platform_invoice_no() as invoice, next_invoice_no(2026) as fee_invoice`;
    expect(Number(n.receipt)).toBeGreaterThan(Number(n.used));
    expect((await copy`select 1 from platform_invoices where invoice_no = ${n.invoice}`).length).toBe(0);
    expect((await copy`select 1 from invoices where invoice_no >= ${n.fee_invoice} and invoice_no like 'INV-2026-%' and length(invoice_no) = ${n.fee_invoice.length}`).length).toBe(0);
    await copy.end();
    expect(await everything(db)).toEqual(intact);
  });

  it("refuses a damaged backup file and leaves nothing half restored", async () => {
    const db = source.db, name = readdirSync(dir)[0], path = join(dir, name), good = readFileSync(path);
    writeFileSync(path, Buffer.concat([good.subarray(0, -1), Buffer.from([good.at(-1)! ^ 1])]));
    const schemas = async () => (await staging.db`select count(*)::int as n from pg_namespace where nspname like 'sp_recovery_%'`)[0].n;
    const was = await schemas();
    await db`insert into restore_requests (school_id, backup_at, backup_id, reason, status, requested_by, approved_by) select school_id, now(), backup_id, 'Damaged file', 'approved', requested_by, approved_by from restore_requests limit 1`;
    expect((await worker()).code).toBe(1);
    expect((await db`select status from restore_requests order by id desc limit 1`)[0].status).toBe("failed");
    expect(await schemas()).toBe(was);
    writeFileSync(path, good);
  });

  it("backs every school up daily, keeps a second copy, and restores from it when the first file is lost", async () => {
    const db = source.db, second = mkdtempSync(join(tmpdir(), "schoolpay-copy-")), env = { BACKUP_COPY_DIR: second };
    try {
      expect(await worker(env, "--daily")).toMatchObject({ code: 0 });
      const schools = await db<{ school_id: number; id: number; copy_state: string; key_id: string; file: string; fresh: boolean }[]>`select distinct on (school_id) school_id, id, copy_state, key_id, storage_ref as file, verified_at > now() - interval '5 minutes' as fresh from tenant_backups where status = 'verified' order by school_id, captured_at desc`;
      expect(schools.length).toBe((await db`select 1 from schools where status in ('active','trial')`).length);
      for (const s of schools) expect([s.copy_state, s.fresh, readFileSync(join(second, s.file)).equals(readFileSync(join(dir, s.file)))]).toEqual(["ok", true, true]);
      expect((await db`select backup_signals() as b`)[0].b).toMatchObject({ missing: 0, copies_failed: 0 });
      // A second run on the same day asks for nothing new.
      const count = async () => (await db`select count(*)::int as n from tenant_backups`)[0].n, was = await count();
      expect(await worker(env, "--daily")).toMatchObject({ code: 0 });
      expect(await count()).toBe(was);
      expect(await worker(env, "--check")).toMatchObject({ code: 0 });
      const wrong = await worker({ ...env, BACKUP_KEY_HEX: "ab".repeat(32) }, "--check");
      expect([wrong.code, wrong.stdout]).toEqual([1, expect.stringContaining(`needs key ${schools[0].key_id}`)]);

      const mine = schools.find((s) => s.school_id === SCHOOL)!, first = join(dir, mine.file), good = readFileSync(first);
      rmSync(first);
      const ask = () => db`insert into restore_requests (school_id, backup_at, backup_id, reason, status, requested_by, approved_by) select school_id, now(), ${mine.id}, 'Lost disk', 'approved', requested_by, approved_by from restore_requests limit 1`;
      const last = async () => (await db<{ status: string; worker_note: string }[]>`select status, worker_note from restore_requests order by id desc limit 1`)[0];
      await ask();
      expect((await worker()).code).toBe(1);
      expect(await last()).toEqual({ status: "failed", worker_note: "The backup file is missing" });
      await ask();
      expect((await worker({ ...env, BACKUP_KEY_HEX: "ab".repeat(32) })).code).toBe(1);
      expect((await last()).worker_note).toBe("This backup was made with another key");
      await ask();
      expect(await worker(env)).toMatchObject({ code: 0 });
      expect((await last()).status).toBe("completed");
      writeFileSync(first, good, { mode: 0o600 });

      // Of two backups from the same old day only the later one stays, in both places.
      const old = (id: number) => mine.file.replace(/backup-\d+/, `backup-${id}`);
      for (const d of [dir, second]) for (const id of [999001, 999002]) writeFileSync(join(d, old(id)), "old");
      for (const id of [999001, 999002]) await db`insert into tenant_backups (id, school_id, status, storage_ref, checksum, schema_version, captured_at, verified_at, copy_state) values (${id}, ${SCHOOL}, 'verified', ${old(id)}, 'x', 'x', date_trunc('day', now()) - interval '800 days' + make_interval(hours => ${id - 999000}), now(), 'ok')`;
      expect(await worker(env)).toMatchObject({ code: 0 });
      expect((await db`select id, status from tenant_backups where id >= 999001 order by id`).map((r) => r.status)).toEqual(["expired", "verified"]);
      for (const d of [dir, second]) expect([existsSync(join(d, old(999001))), existsSync(join(d, old(999002))), existsSync(join(d, mine.file))]).toEqual([false, true, true]);
      await db`delete from tenant_backups where id >= 999001`;
    } finally { rmSync(second, { recursive: true, force: true }); }
  });

  it("stops when a table has no backup decision", async () => {
    await source.db`create table forgotten (id int, school_id int)`;
    await source.db`insert into tenant_backups (school_id) values (${SCHOOL})`;
    const r = await worker();
    expect([r.code, r.stderr]).toEqual([1, expect.stringContaining("Tables without a backup decision: forgotten")]);
    await source.db`drop table forgotten`;
  });
});
