import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { lstat, mkdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import postgres, { type TransactionSql } from "postgres";
import { openBackup, sealBackup } from "../src/lib/backup-envelope";
import { expired } from "../src/lib/backup-retention";
import { notBackedUp, schoolBackupScope } from "./backup-scope";
import { differences, recoveryTotals, type Totals } from "./recovery-totals";

const sourceUrl = process.env.DATABASE_URL;
const stageUrl = process.env.BACKUP_STAGING_URL;
const directory = process.env.BACKUP_PRIVATE_DIR;
/** A second place that a fault of the first one can't reach: another disk, or a bucket mounted as a folder. */
const copyDirectory = process.env.BACKUP_COPY_DIR || null;
const keyHex = process.env.BACKUP_KEY_HEX ?? "";
const sourceSchema = process.env.DB_SCHEMA || "public";
if (!sourceUrl || !stageUrl || !directory || !isAbsolute(directory) || !/^[0-9a-f]{64}$/i.test(keyHex)
  || (copyDirectory && (!isAbsolute(copyDirectory) || copyDirectory === directory))
  || !/^[a-z_][a-z0-9_]*$/.test(sourceSchema)) throw new Error("Backup worker configuration is incomplete");
const stageName = new URL(stageUrl).pathname.slice(1);
if (stageName === new URL(sourceUrl).pathname.slice(1) || !/^schoolpay_restore_[a-z0-9_]+$/.test(stageName)) {
  throw new Error("Restore verification requires a separately named schoolpay_restore_* staging database");
}
const key = Buffer.from(keyHex, "hex");
const source = postgres(sourceUrl, { max: 1, onnotice: () => {}, connection: { search_path: `${sourceSchema},public` } });
const staging = postgres(stageUrl, { max: 1, onnotice: () => {} });
const sha = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
/** Tells which key a file needs without giving the key away. */
const keyId = createHash("sha256").update("schoolpay-backup-key").update(key).digest("hex").slice(0, 12);
const places = copyDirectory ? [directory, copyDirectory] : [directory];
const files = readdirSync("db/migrations").filter((name) => name.endsWith(".sql")).sort();
const migrations = files.map((name) => readFileSync(join("db/migrations", name), "utf8"));
const schemaVersion = sha(JSON.stringify([files, migrations]));
const names = Object.keys(schoolBackupScope);
type Snapshot = { version: string; schoolId: number; totals: Totals; tables: Record<string, { rows: string; count: number }> };
type Job = { id: number; school_id: number; attempt_id: string };

async function snapshot(schoolId: number): Promise<Snapshot> {
  return source.begin("isolation level repeatable read read only", async (tx) => {
    const unknown = (await tx<{ name: string }[]>`select c.relname as name from pg_class c where c.relkind = 'r' and c.relnamespace = current_schema()::regnamespace`)
      .map((t) => t.name).filter((name) => !(name in schoolBackupScope) && !(name in notBackedUp));
    if (unknown.length) throw new Error(`Tables without a backup decision: ${unknown.join(", ")}. Add them to scripts/backup-scope.ts.`);
    const userRefs = await tx<{ table_name: string; column_name: string }[]>`
      select t.relname as table_name, a.attname as column_name
      from pg_constraint c join pg_class t on t.oid=c.conrelid
      join pg_attribute a on a.attrelid=t.oid and a.attnum=c.conkey[1]
      where c.contype='f' and array_length(c.conkey,1)=1 and c.confrelid='users'::regclass
        and t.relnamespace=current_schema()::regnamespace and not a.attnotnull`;
    const tables: Snapshot["tables"] = {};
    for (const name of names) {
      // Optional cross-school actor references are redacted instead of copying external accounts.
      const redact = userRefs.filter((entry) => entry.table_name === name).map(({ column_name }) => {
        if (!/^[a-z_]+$/.test(column_name)) throw new Error("Unsupported backup column");
        return `case when r."${column_name}" is not null and not exists
          (select 1 from users u where u.id = r."${column_name}" and u.school_id = $1)
          then jsonb_build_object('${column_name}', null) else '{}'::jsonb end`;
      });
      const localLearner = name === "learners" ? [
        "(select jsonb_build_object('full_name', s.full_name, 'date_of_birth', s.date_of_birth, 'gender', s.gender) from students s where s.school_id = $1 and s.learner_id = r.id)",
      ] : [];
      const doc = ["to_jsonb(r)", ...localLearner, ...redact].join(" || ");
      const [table] = await tx.unsafe<{ rows: string; count: number }[]>(
        `select coalesce(jsonb_agg(${doc}),'[]'::jsonb)::text as rows, count(*)::int as count from "${name}" r where ${schoolBackupScope[name]}`, [schoolId]);
      tables[name] = table;
    }
    if (tables.schools.count !== 1) throw new Error("School was not found");
    return { version: schemaVersion, schoolId, totals: await recoveryTotals(tx, schoolId), tables };
  });
}

/** Builds the school in a schema of its own on the staging database, proves it equals the snapshot, and returns the figures it found there. */
async function stagedCopy(data: Snapshot, name: string, keep: boolean): Promise<Totals> {
  if (!/^sp_recovery_[a-f0-9]{32}$/.test(name)) throw new Error("Invalid staging schema");
  if (data.version !== schemaVersion || !Number.isSafeInteger(data.schoolId) || data.schoolId < 1
    || Object.keys(data.tables).length !== names.length) throw new Error("Incompatible snapshot");
  await staging`create schema ${staging(name)}`;
  let retained = false, found: Totals = {};
  try {
    for (const migration of migrations) await staging.begin(async (tx) => {
      await stageSearchPath(tx, name);
      await tx.unsafe(migration);
    });
    await staging.begin(async (tx) => {
      await stageSearchPath(tx, name);
      const foreignKeys = await tx<{ table_name: string; constraint_name: string }[]>`
        select t.relname as table_name, c.conname as constraint_name from pg_constraint c join pg_class t on t.oid=c.conrelid
        where t.relnamespace=current_schema()::regnamespace and c.contype='f' and not c.condeferrable`;
      for (const f of foreignKeys) await tx`alter table ${tx(f.table_name)} alter constraint ${tx(f.constraint_name)} deferrable`;
      await tx`set constraints all deferred`;
      for (const table of names) await tx`alter table ${tx(table)} disable trigger user`;
      for (const table of names) {
        const entry = data.tables[table];
        if (!entry || typeof entry.rows !== "string" || !Number.isSafeInteger(entry.count) || entry.count < 0) throw new Error("Invalid table in snapshot");
        const columnRows = await tx<{ column_name: string }[]>`select column_name from information_schema.columns
          where table_schema=current_schema() and table_name=${table} and is_generated='NEVER' order by ordinal_position`;
        const columns = columnRows.map((col) => col.column_name);
        await tx`insert into ${tx(table)} (${tx(columns)}) select ${tx(columns)} from jsonb_populate_recordset(null::${tx(table)}, ${entry.rows}::text::jsonb)`;
      }
      await tx`set constraints all immediate`;
      for (const f of foreignKeys) await tx`alter table ${tx(f.table_name)} alter constraint ${tx(f.constraint_name)} not deferrable`;
      // Verify ownership and row counts inside the isolated schema before publishing it.
      const [school] = await tx<{ id: number }[]>`select id from schools`;
      if (school?.id !== data.schoolId || data.tables.schools.count !== 1) throw new Error("School mismatch");
      for (const table of names) {
        const [row] = await tx.unsafe<{ count: number; owned: number }[]>(
          `select count(*)::int as count, count(*) filter(where ${schoolBackupScope[table]})::int as owned from "${table}" r`, [data.schoolId]);
        if (row.count !== data.tables[table].count || row.owned !== row.count) throw new Error("Backup rows do not match their school manifest");
        await tx`alter table ${tx(table)} enable trigger user`;
      }
      const sequences = await tx<{ table_name: string; column_name: string; seq: string }[]>`
        select table_name, column_name, pg_get_serial_sequence(format('%I.%I',table_schema,table_name),column_name) as seq
        from information_schema.columns where table_schema=current_schema() and column_default like 'nextval(%'`;
      for (const sequence of sequences) {
        if (!sequence.seq || !names.includes(sequence.table_name)) continue;
        await tx`select setval(${sequence.seq}::regclass, greatest(1, coalesce(max(${tx(sequence.column_name)}),0)), count(*) > 0)
          from ${tx(sequence.table_name)}`;
      }
      await tx`select setval('receipt_no_seq', greatest(1, coalesce(max(nullif(regexp_replace(receipt_no,'\\D','','g'),'')::bigint),0)), count(*) > 0) from payments`;
      await tx`select setval('invoice_no_seq', greatest(1, coalesce(max((regexp_match(invoice_no, '^INV-\\d{4}-(\\d{1,9})$'))[1]::bigint),0)), count(*) > 0) from invoices where invoice_no ~ '^INV-\\d{4}-\\d{1,9}$'`;
      await tx`select setval('platform_invoice_no_seq', greatest(1, coalesce(max(nullif(regexp_replace(invoice_no,'\\D','','g'),'')::bigint),0)), count(*) > 0) from platform_invoices`;
      found = await recoveryTotals(tx, data.schoolId);
      const wrong = differences(data.totals, found);
      if (wrong.length) throw new Error(`The restored figures differ from the snapshot: ${wrong.join("; ")}`);
    });
    retained = keep;
  } finally {
    // Only schemas generated by this worker in the separate staging DB are eligible for cleanup.
    if (!retained) await staging`drop schema ${staging(name)} cascade`;
  }
  return found;
}

async function stageSearchPath(tx: TransactionSql, name: string) {
  await tx`select set_config('search_path', ${name + ", public"}, true)`;
}

const scope = (job: Job) => `${job.school_id}:${job.id}`;
const freshSchema = () => "sp_recovery_" + randomUUID().replaceAll("-", "");

/** Writes a file so that it is either complete or not there. */
async function store(place: string, file: string, bytes: Buffer) {
  const target = join(place, file), temporary = target + ".partial";
  try {
    await rm(temporary, { force: true });
    await writeFile(temporary, bytes, { flag: "wx", mode: 0o600, flush: true });
    await rename(temporary, target);
    const back = await readFile(target);
    if (sha(back) !== sha(bytes)) throw new Error("The stored file is not what was written");
    return back;
  } catch (error) {
    await Promise.all([temporary, target].map((path) => unlink(path).catch(() => {})));
    throw error;
  }
}
/** The file from the first place that still has it undamaged. */
async function fetchArtifact(b: { school_id: number; id: number; storage_ref: string; checksum: string }) {
  if (!new RegExp(`^school-${b.school_id}-backup-${b.id}-[0-9a-f-]{36}\\.spbk$`).test(b.storage_ref)) throw new Error("Invalid storage reference");
  let found = false;
  for (const place of places) {
    const bytes = await readFile(join(place!, b.storage_ref)).catch(() => null);
    if (!bytes) continue;
    found = true;
    if (sha(bytes) === b.checksum) return bytes;
  }
  throw new Error(found ? "Backup checksum mismatch" : "Backup file missing");
}

/** Asks for a backup of every running school that has none from the last 20 hours. */
async function askForDaily() {
  const asked = await source`insert into tenant_backups (school_id) select s.id from schools s where s.status in ('active','trial')
    and not exists (select 1 from tenant_backups b where b.school_id = s.id and (b.status in ('requested','running') or (b.status = 'verified' and b.captured_at > now() - interval '20 hours')))
    on conflict do nothing`;
  if (asked.count) console.log(`Asked for ${asked.count} daily backups`);
}

async function copyAgain() {
  if (!copyDirectory) return;
  for (const b of await source<{ id: number; school_id: number; storage_ref: string; checksum: string }[]>`select id, school_id, storage_ref, checksum from tenant_backups where status = 'verified' and copy_state is distinct from 'ok' order by id`) {
    let state = "failed";
    try { await store(copyDirectory, b.storage_ref, await fetchArtifact(b)); state = "ok"; } catch { console.error(`Backup ${b.id} has no second copy`); process.exitCode = 1; }
    await source`update tenant_backups set copy_state = ${state} where id = ${b.id}`;
  }
}

/** src/lib/backup-retention.ts. A backup somebody wants to restore is left alone. */
async function removeExpired() {
  const all = await source<{ id: number; school_id: number; captured_at: Date; storage_ref: string }[]>`select id, school_id, captured_at, storage_ref from tenant_backups b where status = 'verified'
    and not exists (select 1 from restore_requests r where r.backup_id = b.id and r.status in ('pending','approved','restoring'))`;
  const newest = new Map((await source<{ school_id: number; id: number }[]>`select distinct on (school_id) school_id, id from tenant_backups where status = 'verified' order by school_id, captured_at desc`).map((r) => [r.school_id, r.id]));
  for (const [school, list] of Map.groupBy(all, (b) => b.school_id)) for (const id of expired(list)) {
    const b = list.find((x) => x.id === id)!;
    if (newest.get(school) === id || !/^school-\d+-backup-\d+-[0-9a-f-]{36}\.spbk$/.test(b.storage_ref)) continue;
    // The row first: a file without a row is only wasted space, a row without a file would promise a backup that is gone.
    await source`update tenant_backups set status = 'expired', expired_at = now() where id = ${id} and status = 'verified'`;
    for (const place of places) await rm(join(place!, b.storage_ref), { force: true });
    console.log(`Backup ${id} removed by the retention rule`);
  }
}

/** Opens the newest backup of every school with the key at hand, in every place, and restores nothing. */
async function check() {
  const latest = await source<{ id: number; school_id: number; storage_ref: string; checksum: string; key_id: string | null; captured_at: Date; schema_version: string }[]>`
    select distinct on (school_id) id, school_id, storage_ref, checksum, key_id, captured_at, schema_version from tenant_backups where status = 'verified' order by school_id, captured_at desc`;
  for (const b of latest) {
    const problems: string[] = [];
    if (b.key_id && b.key_id !== keyId) problems.push(`needs key ${b.key_id}, this one is ${keyId}`);
    for (const [i, place] of places.entries()) {
      const name = i ? "second copy" : "first copy", bytes = await readFile(join(place!, b.storage_ref)).catch(() => null);
      if (!bytes) problems.push(`${name} missing`);
      else if (sha(bytes) !== b.checksum) problems.push(`${name} damaged`);
      else try { openBackup(bytes, key, scope({ id: b.id, school_id: b.school_id, attempt_id: "" })); } catch { problems.push(`${name} does not open`); }
    }
    if (b.schema_version !== schemaVersion) problems.push("made by another release: restore it with that release");
    if (problems.some((p) => !p.startsWith("made by"))) process.exitCode = 1;
    console.log(`School ${b.school_id}, backup ${b.id}, ${Math.round((Date.now() - b.captured_at.getTime()) / 3_600_000)} hours old: ${problems.join("; ") || "opens"}`);
  }
  if (!latest.length) { console.log("No verified backup yet"); process.exitCode = 1; }
}

/** Rebuilds the newest backup of every school in the staging database and compares it with the figures noted at the backup. The source is only read. */
async function drill(report: string) {
  const latest = await source<{ id: number; school_id: number; storage_ref: string; checksum: string; captured_at: Date; totals: Totals }[]>`
    select distinct on (school_id) id, school_id, storage_ref, checksum, captured_at, totals from tenant_backups where status = 'verified' order by school_id, captured_at desc`;
  if (!latest.length) throw new Error("No verified backup yet");
  const done = [];
  for (const b of latest) {
    try {
      const manifest = JSON.parse(openBackup(await fetchArtifact(b), key, `${b.school_id}:${b.id}`).toString("utf8")) as Snapshot;
      if (manifest.schoolId !== b.school_id) throw new Error("School mismatch");
      const schema = freshSchema(), found = await stagedCopy(manifest, schema, true), wrong = differences(b.totals, found);
      if (wrong.length) throw new Error(`${wrong.length} figures differ from the backup's record`);
      done.push({ backup: b.id, school: b.school_id, schema, captured: b.captured_at });
      // Counts only: the log of a public repository is public.
      console.log(`School ${b.school_id}, backup ${b.id} of ${b.captured_at.toISOString()}: ${Object.keys(found).length} figures equal, ${["students", "invoices", "payments", "upload_files"].map((t) => `${manifest.tables[t].count} ${t}`).join(", ")}`);
    } catch (error) {
      console.error(`School ${b.school_id}, backup ${b.id} could not be restored (${error instanceof Error && "code" in error ? error.code : error instanceof Error ? error.message : "verification"})`);
      process.exitCode = 1;
    }
  }
  await writeFile(report, JSON.stringify(done));
}

async function runBackup() {
  const [job] = await source<Job[]>`
    update tenant_backups set status='running', started_at=now(), attempt_id=${randomUUID()}, worker_note=null
    where id=(select id from tenant_backups where status='requested' or
      (status='running' and started_at < now() - interval '2 hours') order by id limit 1 for update skip locked)
    returning id, school_id, attempt_id`;
  if (!job) return false;
  const file = `school-${job.school_id}-backup-${job.id}-${job.attempt_id}.spbk`;
  const target = join(directory!, file);
  try {
    const manifest = await snapshot(job.school_id);
    const captured = new Date();
    const bytes = sealBackup(Buffer.from(JSON.stringify(manifest)), key, scope(job));
    const persisted = await store(directory!, file, bytes);
    const verified = JSON.parse(openBackup(persisted, key, scope(job)).toString("utf8")) as Snapshot;
    await stagedCopy(verified, freshSchema(), false);
    const result = await source`update tenant_backups set status='verified', storage_ref=${file}, checksum=${sha(persisted)},
      captured_at=${captured}, verified_at=now(), schema_version=${schemaVersion}, totals=${source.json(verified.totals)}, key_id=${keyId}, size_bytes=${persisted.length}, worker_note=null
      where id=${job.id} and attempt_id=${job.attempt_id} and status='running' returning id`;
    if (!result.length) await unlink(target);
    console.log(`Backup ${job.id} verified`);
  } catch (error) {
    await unlink(target).catch(() => {});
    await source`update tenant_backups set status='failed', worker_note='Snapshot or staging verification failed'
      where id=${job.id} and attempt_id=${job.attempt_id}`;
    console.error(`Backup ${job.id} failed (${error instanceof Error && "code" in error ? error.code : error instanceof Error ? error.message : "verification"})`);
    process.exitCode = 1;
  }
  return true;
}

async function runRestore() {
  const [job] = await source<(Job & { artifact_id: number; storage_ref: string; checksum: string; key_id: string | null })[]>`
    update restore_requests r set status='restoring', started_at=now(), attempt_id=${randomUUID()}, worker_note=null
    from tenant_backups b
    where r.backup_id=b.id and b.school_id=r.school_id and b.status='verified'
      and r.id=(select q.id from restore_requests q join tenant_backups a on a.id=q.backup_id
        where q.status='approved' and q.approved_by is not null and q.approved_by is distinct from q.requested_by
          and a.school_id=q.school_id and a.status='verified' order by q.id limit 1 for update of q skip locked)
    returning r.id, r.school_id, r.attempt_id, b.id as artifact_id, b.storage_ref, b.checksum, b.key_id`;
  if (!job) return false;
  try {
    const bytes = await fetchArtifact({ id: job.artifact_id, school_id: job.school_id, storage_ref: job.storage_ref, checksum: job.checksum });
    if (job.key_id && job.key_id !== keyId) throw new Error("Backup key mismatch");
    const manifest = JSON.parse(openBackup(bytes, key, `${job.school_id}:${job.artifact_id}`).toString("utf8")) as Snapshot;
    if (manifest.schoolId !== job.school_id) throw new Error("School mismatch");
    const name = freshSchema();
    const totals = await stagedCopy(manifest, name, true);
    await source`update restore_requests set status='completed', staging_schema=${name}, totals=${source.json(totals)}, completed_at=now(),
      worker_note='Restored and verified in the isolated staging database'
      where id=${job.id} and attempt_id=${job.attempt_id}`;
    console.log(`Restore ${job.id} completed in staging`);
  } catch (error) {
    const known: Record<string, string> = { "Backup key mismatch": "This backup was made with another key", "Backup checksum mismatch": "The backup file is damaged", "Backup file missing": "The backup file is missing", "Incompatible snapshot": "This backup was made by another release. Restore it with the worker of that release" };
    await source`update restore_requests set status='failed', completed_at=now(), worker_note=${known[error instanceof Error ? error.message : ""] ?? "Artifact or staging validation failed"}
      where id=${job.id} and attempt_id=${job.attempt_id}`;
    console.error(`Restore ${job.id} failed (${error instanceof Error && "code" in error ? error.code : error instanceof Error ? error.message : "verification"})`);
    process.exitCode = 1;
  }
  return true;
}

async function main() {
  try {
    await mkdir(directory!, { recursive: true, mode: 0o700 });
    const storage = await lstat(directory!);
    if (!storage.isDirectory() || (storage.mode & 0o077) !== 0) throw new Error("Backup directory must be private (0700)");
    if (process.argv.includes("--check")) return await check();
    if (process.argv.includes("--drill")) return await drill(process.env.DRILL_REPORT!);
    if (process.argv.includes("--daily")) await askForDaily();
    // One school's failure must not cost the others their backup, so the queue is worked to its end.
    while (await runBackup());
    // Where the staging database is thrown away afterwards, a restore would vanish with it, so its request stays open.
    if (!process.argv.includes("--no-restore")) while (await runRestore());
    await copyAgain();
    await removeExpired();
  } finally {
    await Promise.all([source.end(), staging.end()]);
  }
}
void main().catch(() => {
  console.error("Backup worker could not complete its queue checks");
  process.exitCode = 1;
});
