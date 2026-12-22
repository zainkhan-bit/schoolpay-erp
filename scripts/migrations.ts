/**
 * The migration ledger. Each file in db/migrations is recorded once it has run, with a checksum, so a release applies only what is
 * new and an edited file is noticed. Every file runs in one transaction together with its ledger row: it is fully applied or not at all.
 */
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type postgres from "postgres";

export type Migration = { name: string; body: string; checksum: string };
type Applied = { name: string; checksum: string; baseline: boolean; applied_at: Date };

/** Line endings don't count: the same file checked out on Windows is still the same migration. */
export const checksum = (body: string) => createHash("sha256").update(body.replace(/\r\n/g, "\n")).digest("hex");

export function readMigrations(dir = join("db", "migrations")): Migration[] {
  return readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().map((name) => {
    const body = readFileSync(join(dir, name), "utf8");
    return { name, body, checksum: checksum(body) };
  });
}

const LOCK = "select pg_advisory_xact_lock(hashtext('schoolpay.migrations'), hashtext(current_schema()))";
export const LEDGER = `create table if not exists schema_migrations (
  name text primary key, checksum text not null check (checksum ~ '^[0-9a-f]{64}$'), baseline boolean not null default false,
  applied_at timestamptz not null default now(), applied_by text not null default current_user, duration_ms int not null default 0);
alter table schema_migrations enable row level security;
do $$ begin if exists (select 1 from pg_roles where rolname = 'schoolpay_app') then revoke all on schema_migrations from schoolpay_app; end if; end $$;`;

export class MigrationError extends Error {}

const hasLedger = async (db: postgres.Sql) => (await db<{ ok: boolean }[]>`select to_regclass(current_schema() || '.schema_migrations') is not null as ok`)[0].ok;
const hasTables = async (db: postgres.Sql) => (await db<{ ok: boolean }[]>`select to_regclass(current_schema() || '.schools') is not null as ok`)[0].ok;
const readLedger = (db: postgres.Sql) => db<Applied[]>`select name, checksum, baseline, applied_at from schema_migrations order by name`;

/** What the ledger says about the files: applied, still to do, and anything that makes going on unsafe. */
export function compare(files: Migration[], ledger: Pick<Applied, "name" | "checksum">[]) {
  const known = new Map(ledger.map((r) => [r.name, r.checksum])), last = ledger.map((r) => r.name).sort().at(-1) ?? "";
  const problems: string[] = [];
  for (const f of files) {
    const was = known.get(f.name);
    if (was && was !== f.checksum) problems.push(`${f.name} was changed after it was applied. Put it back and add a new migration instead.`);
    if (!was && f.name < last) problems.push(`${f.name} comes before ${last}, which is already applied. Give it a higher number.`);
  }
  for (const name of known.keys()) if (!files.some((f) => f.name === name)) problems.push(`${name} is applied here but missing from this release. Deploy a newer release instead.`);
  return { problems, pending: files.filter((f) => !known.has(f.name)) };
}

export async function status(db: postgres.Sql, files = readMigrations()) {
  const ledger = (await hasLedger(db)) ? await readLedger(db) : null;
  return { ledger, needsBaseline: !ledger?.length && (await hasTables(db)), ...compare(files, ledger ?? []) };
}

/** Applies what is new. Two deploys at the same time are safe: each file waits for the lock, then checks the ledger again. */
export async function migrate(db: postgres.Sql, files = readMigrations(), log: (line: string) => void = () => {}) {
  const before = await status(db, files);
  if (before.needsBaseline) throw new MigrationError("This database already has SchoolPay tables but no migration ledger. Record what it has first: npm run db:migrate -- baseline --through <file>");
  if (before.problems.length) throw new MigrationError(before.problems.join("\n"));
  await db.begin(async (tx) => { await tx.unsafe(LOCK); await tx.unsafe(LEDGER); });
  const applied: string[] = [];
  for (const f of before.pending) {
    const ran = await db.begin(async (tx) => {
      await tx.unsafe(LOCK);
      const [done] = await tx<{ checksum: string }[]>`select checksum from schema_migrations where name = ${f.name}`;
      if (done) {
        if (done.checksum !== f.checksum) throw new MigrationError(`${f.name} was applied by another release with different contents.`);
        return false;
      }
      const started = Date.now();
      await tx.unsafe(f.body);
      await tx`insert into schema_migrations (name, checksum, duration_ms) values (${f.name}, ${f.checksum}, ${Date.now() - started})`;
      return true;
    }).catch((e: unknown) => {
      if (e instanceof MigrationError) throw e;
      throw new MigrationError(`${f.name} failed and was rolled back: ${e instanceof Error ? e.message : e}. Files before it stay applied. Fix it and run again.`, { cause: e });
    });
    if (ran) applied.push(f.name);
    log(`${ran ? "applied" : "already applied by another deploy"}  ${f.name}`);
  }
  return applied;
}

/** The shape of a schema: columns, indexes, constraints, functions, triggers and policies, without the schema's own name. */
export async function fingerprint(db: postgres.Sql | postgres.TransactionSql, schema: string) {
  const rows = await db<{ item: string }[]>`
    select 'column ' || table_name || '.' || column_name || ' ' || udt_name || ' null=' || is_nullable || ' default=' || coalesce(column_default, '') as item from information_schema.columns where table_schema = ${schema}
    union all select 'index ' || indexdef from pg_indexes where schemaname = ${schema}
    union all select 'constraint ' || c.relname || ' ' || pg_get_constraintdef(o.oid) from pg_constraint o join pg_class c on c.oid = o.conrelid where o.connamespace = ${schema}::regnamespace and o.contype <> 'n'
    union all select 'function ' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') definer=' || p.prosecdef || ' ' || md5(p.prosrc) from pg_proc p where p.pronamespace = ${schema}::regnamespace
    union all select 'trigger ' || c.relname || ' ' || pg_get_triggerdef(t.oid) from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = ${schema}::regnamespace and not t.tgisinternal
    union all select 'policy ' || tablename || '.' || policyname || ' ' || cmd || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '') from pg_policies where schemaname = ${schema}`;
  // Extensions keep their functions in a schema of their own on some hosts and in this one on others, so they are left out.
  const extension = await db<{ name: string }[]>`select p.proname as name from pg_depend d join pg_proc p on p.oid = d.objid where d.deptype = 'e' and p.pronamespace = ${schema}::regnamespace`;
  const skip = new Set(extension.map((e) => e.name));
  return new Set(rows.map((r) => r.item).filter((i) => !i.includes("schema_migrations") && !(i.startsWith("function ") && skip.has(i.slice(9, i.indexOf("("))))).map((i) => i.replaceAll(`${schema}.`, "").replaceAll(/\s+/g, " ")));
}

/**
 * Records files as applied on a database that was set up before the ledger existed. Nothing in the tables changes. The files are first
 * replayed into an empty scratch schema, and the ledger is written only when the real schema has everything the scratch one has.
 */
export async function baseline(db: postgres.Sql, through: string, files = readMigrations(), opts: { force?: boolean } = {}) {
  const upto = files.filter((f) => f.name <= through);
  if (!files.some((f) => f.name === through)) throw new MigrationError(`There is no migration called ${through}.`);
  if (!(await hasTables(db))) throw new MigrationError("This database has no SchoolPay tables. Run the migrations instead of a baseline.");
  if ((await hasLedger(db)) && (await readLedger(db)).length) throw new MigrationError("This database already has a ledger.");
  const missing = opts.force ? [] : await differences(db, upto);
  if (missing.length) throw new MigrationError(`The database does not match ${through}. Missing or different:\n${missing.slice(0, 40).map((m) => `  ${m}`).join("\n")}${missing.length > 40 ? `\n  and ${missing.length - 40} more` : ""}`);
  await db.begin(async (tx) => {
    await tx.unsafe(LOCK);
    await tx.unsafe(LEDGER);
    if ((await tx`select 1 from schema_migrations limit 1`).length) throw new MigrationError("Another deploy has just written the ledger.");
    await tx`insert into schema_migrations ${tx(upto.map((f) => ({ name: f.name, checksum: f.checksum, baseline: true })))}`;
  });
  return upto.map((f) => f.name);
}

const ROLLBACK = Symbol("rollback");
/** What the files create that this database doesn't have. The scratch schema lives in a transaction that is always rolled back. */
async function differences(db: postgres.Sql, files: Migration[]) {
  const [{ schema, path }] = await db<{ schema: string; path: string }[]>`select current_schema() as schema, current_setting('search_path') as path`;
  const real = await fingerprint(db, schema), scratch = `sp_scratch_${randomBytes(6).toString("hex")}`;
  let missing: string[] = [];
  await db.begin(async (tx) => {
    await tx`create schema ${tx(scratch)}`;
    // Without the real schema: a file that looks whether a table exists would find the real one and skip its own.
    const others = path.split(",").map((p) => p.trim().replace(/^"|"$/g, "")).filter((p) => p && p !== "$user" && p !== schema);
    await tx`select set_config('search_path', ${[scratch, ...others].join(", ")}, true)`;
    for (const f of files) await tx.unsafe(f.body);
    missing = [...(await fingerprint(tx, scratch))].filter((i) => !real.has(i)).sort();
    throw ROLLBACK;
  }).catch((e: unknown) => { if (e !== ROLLBACK) throw e; });
  return missing;
}

/** One file for a SQL editor, for hosts where the release command can't reach the database. It checks the ledger the same way. */
export function asSqlFile(files: Migration[], schema: string) {
  return [`-- SchoolPay release: ${files.map((f) => f.name).join(", ")}`, "-- Runs as one transaction. If any part fails, nothing changes.", "begin;", `set local search_path = ${schema}, public, extensions;`, `${LOCK};`, LEDGER,
    ...files.flatMap((f) => [
      `do $ledger$ begin if exists (select 1 from schema_migrations where name = '${f.name}') then raise exception '${f.name} is already applied'; end if; end $ledger$;`,
      f.body, `insert into schema_migrations (name, checksum) values ('${f.name}', '${f.checksum}');`]), "commit;", ""].join("\n");
}
/** The ledger rows for a database whose files were run by hand before the ledger existed. */
export function baselineSql(files: Migration[], schema: string) {
  return ["begin;", `set local search_path = ${schema}, public, extensions;`, LEDGER, `insert into schema_migrations (name, checksum, baseline) values\n${files.map((f) => `  ('${f.name}', '${f.checksum}', true)`).join(",\n")}\non conflict (name) do nothing;`, "commit;", ""].join("\n");
}
