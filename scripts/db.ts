/**
 * Apply migrations or the seed to DATABASE_URL.
 *   npm run db:migrate   – applies the files in db/migrations that the ledger does not have yet (docs/RELEASES_AND_RECOVERY.md)
 *   npm run db:migrate -- status | baseline --through <file> | sql [--from <file>] | baseline-sql --through <file>
 *   npm run db:seed      – regenerates db/seed.sql and loads it (wipes ALL data first)
 *   npm run db:demo-extras – adds db/demo-extras.sql (demo rows for the newer modules) on top of
 *                          the seed; no wipe, safe to repeat, adds nothing if the demo school is absent
 * The seed refuses to run against a non-local database unless ALLOW_DEMO_SEED=yes,
 * so the live database can't be wiped and refilled with demo schools by accident.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { asSqlFile, baseline, baselineSql, migrate, MigrationError, readMigrations, status } from "./migrations";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set. Copy .env.example to .env.local and fill it in.");
  process.exit(1);
}
const schema = process.env.DB_SCHEMA;
if (schema && !/^[a-z_][a-z0-9_]*$/.test(schema)) {
  console.error("DB_SCHEMA must be a plain lowercase identifier.");
  process.exit(1);
}
const sql = postgres(url, {
  max: 1,
  onnotice: () => {},
  ssl: url.includes("supabase") ? "require" : undefined,
  connection: schema ? { search_path: `${schema},public,extensions` } : {},
});

const isLocal = (u: string) => {
  try {
    return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(u).hostname);
  } catch {
    return false;
  }
};

async function main() {
  const cmd = process.argv[2];
  if (cmd === "seed" && !isLocal(url!) && process.env.ALLOW_DEMO_SEED !== "yes") {
    console.error("Refusing to load demo data: DATABASE_URL is not a local database. The seed wipes every table first.");
    console.error("If this really is a demo database, run again with ALLOW_DEMO_SEED=yes.");
    process.exit(1);
  }
  if (schema && cmd !== "sql" && cmd !== "baseline-sql") await sql.unsafe(`create schema if not exists ${schema}`);
  if (cmd !== "seed" && cmd !== "extras") return release(process.argv.slice(cmd === "migrate" ? 3 : 2));
  const file = join("db", cmd === "seed" ? "seed.sql" : "demo-extras.sql");
  process.stdout.write(`→ ${file} … `);
  await sql.unsafe(readFileSync(file, "utf8"));
  console.log("ok");
  if (cmd === "seed") {
    // the seed brings its own receipts, so receipt numbers continue after them
    await sql.unsafe(`select setval('receipt_no_seq', coalesce((select max(nullif(regexp_replace(receipt_no, '\\D', '', 'g'), '')::bigint) from payments), 0) + 1, false) where to_regclass('receipt_no_seq') is not null`);
    await sql.unsafe(`select setval('platform_invoice_no_seq', coalesce((select max(nullif(regexp_replace(invoice_no, '\\D', '', 'g'), '')::bigint) from platform_invoices), 0) + 1, false)`);
  }
  await sql.end();
}

const option = (args: string[], name: string) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
async function release(args: string[]) {
  const files = readMigrations(), name = (v?: string) => files.find((f) => v && (f.name === v || f.name.startsWith(`${v}_`)))?.name;
  const need = (flag: string) => name(option(args, flag)) ?? (() => { throw new MigrationError(`Say which file: ${flag} 0038`); })();
  switch (args[0]) {
    case undefined: {
      const done = await migrate(sql, files, (line) => console.log(line));
      console.log(done.length ? `${done.length} migration(s) applied` : "Nothing to apply");
      break;
    }
    case "status": {
      const s = await status(sql, files);
      console.log(s.needsBaseline ? "No ledger yet: this database needs a baseline" : `${s.ledger?.length ?? 0} applied, ${s.pending.length} pending`);
      for (const p of s.pending) console.log(`pending  ${p.name}`);
      for (const p of s.problems) console.log(`problem  ${p}`);
      if (s.problems.length || s.needsBaseline) process.exitCode = 1;
      break;
    }
    case "baseline": console.log(`${(await baseline(sql, need("--through"), files)).length} migration(s) recorded as already applied`); break;
    case "sql": { const from = need("--from"); console.log(asSqlFile(files.filter((f) => f.name >= from), schema ?? "public")); break; }
    case "baseline-sql": { const to = need("--through"); console.log(baselineSql(files.filter((f) => f.name <= to), schema ?? "public")); break; }
    default: throw new MigrationError(`Unknown command: ${args[0]}`);
  }
  await sql.end();
}
main().catch(async (e) => {
  console.error(e instanceof MigrationError ? e.message : e);
  await sql.end();
  process.exit(1);
});
