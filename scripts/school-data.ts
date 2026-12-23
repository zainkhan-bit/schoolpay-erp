/**
 * What happens to a school's data when it leaves (docs/SCHOOL_LEAVES.md).
 *   npm run school:export -- <school id> <new folder>             one CSV file per table and every clean uploaded file
 *   npm run school:delete -- <school id>                          shows what would be deleted and changes nothing
 *   npm run school:delete -- <school id> --name "<exact name>"    deletes it. The school has to be suspended.
 * Uses DATABASE_URL (the owner of the tables, not the website's role) and DB_SCHEMA.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import postgres, { type Sql, type TransactionSql } from "postgres";
import { toCsv } from "../src/lib/csv";
import { schoolBackupScope } from "./backup-scope";

/** Sign-in and payment secrets are nobody's export. */
const SECRET = /(^|_)(password_hash|code_hash|token|token_hash|secret|secrets|secret_hint|credentials)$/;
/** Files are exported as files. */
const FILES = new Set(["upload_files"]);
/** Kept for tax and accounting law. The school's row stays as the name on those invoices, without its contact details. */
export const KEPT = ["schools", "subscriptions", "subscription_plans", "platform_invoices"];
/** Rows of the school that a backup leaves out, but a deletion must not. */
const ALSO: Record<string, string> = {
  ...Object.fromEntries(["sessions", "auth_tokens", "backup_codes", "notifications", "ai_messages"].map((t) => [t, "exists (select 1 from users u where u.id = r.user_id and u.school_id = $1)"])),
  notification_deliveries: "(r.school_id = $1 or exists (select 1 from users u where u.id = r.user_id and u.school_id = $1))",
  application_access_tokens: "exists (select 1 from applications a where a.id = r.application_id and a.school_id = $1)",
  restore_requests: "r.school_id = $1",
  tenant_backups: "r.school_id = $1",
  // A learner who also studied elsewhere stays: the other school still needs the record.
  learners: "exists (select 1 from students s where s.learner_id = r.id and s.school_id = $1) and not exists (select 1 from students s where s.learner_id = r.id and s.school_id <> $1)",
};
const deletion: Record<string, string> = Object.fromEntries(Object.entries({ ...schoolBackupScope, ...ALSO, messages: "r.school_id = $1", upload_files: "exists (select 1 from uploads u where u.id = r.upload_id and u.school_id = $1)" }).filter(([t]) => !KEPT.includes(t)));

export async function exportSchool(db: Sql, schoolId: number, folder: string) {
  return db.begin("isolation level repeatable read read only", async (tx) => {
    const [school] = await tx<{ name: string }[]>`select name from schools where id = ${schoolId}`;
    if (!school) throw new Error("There is no school with this number");
    // The folder must be new, so two schools never end up in one export.
    await mkdir(folder, { mode: 0o700 });
    const counts: Record<string, number> = {};
    for (const [table, scope] of Object.entries(schoolBackupScope)) {
      if (FILES.has(table)) continue;
      const columns = (await tx<{ name: string; type: string }[]>`select column_name as name, data_type as type from information_schema.columns
        where table_schema = current_schema() and table_name = ${table} order by ordinal_position`).filter((c) => !SECRET.test(c.name) && c.type !== "bytea").map((c) => c.name);
      const rows = await tx.unsafe(`select ${columns.map((c) => `r."${c}"::text as "${c}"`).join(", ")} from "${table}" r where ${scope}`, [schoolId]);
      counts[table] = rows.length;
      if (rows.length) await writeFile(join(folder, `${table}.csv`), toCsv(columns, rows.map((r) => columns.map((c) => r[c]))), { mode: 0o600 });
    }
    const files = await tx<{ id: string; file_name: string }[]>`select id::text, file_name from uploads where school_id = ${schoolId} and status = 'clean' and removed_at is null order by id`;
    if (files.length) await mkdir(join(folder, "files"), { mode: 0o700 });
    let saved = 0;
    for (const f of files) {
      const [file] = await tx<{ data: Buffer }[]>`select data from upload_files where upload_id = ${f.id}`;
      if (!file) continue;
      await writeFile(join(folder, "files", `${f.id}-${f.file_name.replace(/[^\p{L}\p{N}._ -]/gu, "_").replace(/^\.+/, "").slice(-100)}`), file.data, { mode: 0o600 });
      saved++;
    }
    return { school: school.name, counts, files: saved, notScanned: (await tx<{ n: number }[]>`select count(*)::int as n from uploads where school_id = ${schoolId} and status <> 'clean' and removed_at is null`)[0].n };
  });
}

/** What a deletion would remove, table by table. */
export async function countSchool(db: Sql | TransactionSql, schoolId: number) {
  const counts: Record<string, number> = {};
  for (const [table, scope] of Object.entries(deletion)) {
    const [{ n }] = await db.unsafe<{ n: number }[]>(`select count(*)::int as n from "${table}" r where ${scope}`, [schoolId]);
    if (n) counts[table] = n;
  }
  return counts;
}

export async function deleteSchool(db: Sql, schoolId: number, name: string) {
  return db.begin("isolation level repeatable read", async (tx) => {
    const [school] = await tx<{ name: string; status: string }[]>`select name, status from schools where id = ${schoolId} for update`;
    if (!school) throw new Error("There is no school with this number");
    if (school.name !== name) throw new Error("The name does not match this school");
    if (school.status !== "suspended") throw new Error("Suspend the school first, so nobody is working in it");
    const files = await tx<{ storage_ref: string }[]>`select storage_ref from tenant_backups where school_id = ${schoolId} and storage_ref is not null`;
    // The rows are chosen before the first one goes: most tables find their school through another table.
    const counts: Record<string, number> = {};
    for (const [table, scope] of Object.entries(deletion)) {
      await tx.unsafe(`create temporary table "gone_${table}" on commit drop as select r.ctid as row from "${table}" r where ${scope.replaceAll("$1", String(schoolId))}`);
    }
    // History tables refuse deletes and links point both ways, so rules rest here and every link is checked below.
    await tx`set local session_replication_role = replica`;
    for (const table of Object.keys(deletion)) {
      const { count } = await tx.unsafe(`delete from "${table}" where ctid in (select row from "gone_${table}")`);
      if (count) counts[table] = count;
    }
    await tx`update schools set email = '', phone = '', address = '', slug = ${`closed-${schoolId}`}, email_domain = '' where id = ${schoolId}`;
    await checkLinks(tx);
    await tx`set local session_replication_role = origin`;
    await tx`insert into audit_log (school_id, user_id, action, entity, entity_id, details, severity) values (null, null, 'tenant.deleted', 'school', ${String(schoolId)}, ${tx.json({ rows: Object.values(counts).reduce((a, b) => a + b, 0) })}, 'critical')`;
    return { counts, backups: files.map((f) => f.storage_ref) };
  });
}

/** Clears optional links to rows that are gone. A required one means another school's record needs this data, so everything is undone. */
async function checkLinks(tx: TransactionSql) {
  const links = await tx<{ child: string; parent: string; cols: string[]; refs: string[]; optional: string[] }[]>`
    select c.relname as child, p.relname as parent,
      array(select a.attname::text from unnest(k.conkey) with ordinality x(n, i) join pg_attribute a on a.attrelid = k.conrelid and a.attnum = x.n order by x.i) as cols,
      array(select a.attname::text from unnest(k.confkey) with ordinality x(n, i) join pg_attribute a on a.attrelid = k.confrelid and a.attnum = x.n order by x.i) as refs,
      array(select a.attname::text from unnest(k.conkey) x(n) join pg_attribute a on a.attrelid = k.conrelid and a.attnum = x.n where not a.attnotnull) as optional
    from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_class p on p.oid = k.confrelid
    where k.contype = 'f' and c.relnamespace = current_schema()::regnamespace`;
  for (const l of links) {
    const broken = `${l.cols.map((c) => `r."${c}" is not null`).join(" and ")} and not exists (select 1 from "${l.parent}" p where ${l.cols.map((c, i) => `p."${l.refs[i]}" = r."${c}"`).join(" and ")})`;
    const clear = l.optional.filter((c) => c !== "school_id");
    if (clear.length) await tx.unsafe(`update "${l.child}" r set ${clear.map((c) => `"${c}" = null`).join(", ")} where ${broken}`);
    const [{ n }] = await tx.unsafe<{ n: number }[]>(`select count(*)::int as n from "${l.child}" r where ${broken}`);
    if (n) throw new Error(`${n} rows of ${l.child} outside this school need its ${l.parent}. Nothing was deleted.`);
  }
}

async function main() {
  const [command, id, ...rest] = process.argv.slice(2);
  const url = process.env.DATABASE_URL, schema = process.env.DB_SCHEMA || "public", schoolId = Number(id);
  if (!url || !/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error("Set DATABASE_URL (and DB_SCHEMA)");
  if (!["export", "delete"].includes(command) || !Number.isSafeInteger(schoolId) || schoolId < 1) throw new Error("Use: export <school id> <new folder>, or delete <school id> [--name \"<exact name>\"]");
  const db = postgres(url, { max: 1, onnotice: () => {}, ssl: url.includes("supabase") ? "require" : undefined, connection: { search_path: `${schema},public` } });
  try {
    if (command === "export") {
      if (!rest[0]) throw new Error("Name a new folder for the export");
      const r = await exportSchool(db, schoolId, rest[0]);
      console.log(`${r.school}: ${Object.values(r.counts).reduce((a, b) => a + b, 0)} rows and ${r.files} files in ${rest[0]}${r.notScanned ? `. ${r.notScanned} files were left out because no scan has cleared them` : ""}`);
    } else if (rest[0] === "--name" && rest[1]) {
      const r = await deleteSchool(db, schoolId, rest[1]);
      console.log(`Deleted ${Object.values(r.counts).reduce((a, b) => a + b, 0)} rows. Kept: the school's name, subscription and invoices.`);
      if (r.backups.length) console.log(`Delete these backup files in every place that holds them:\n${r.backups.join("\n")}`);
    } else {
      const [school] = await db<{ name: string; status: string }[]>`select name, status from schools where id = ${schoolId}`;
      if (!school) throw new Error("There is no school with this number");
      console.log(`${school.name} (${school.status}). A deletion would remove:`);
      console.table(await countSchool(db, schoolId));
      console.log("Nothing was changed. Export the school first, then run this again with --name and the exact name.");
    }
  } finally { await db.end(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
