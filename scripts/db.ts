/**
 * Apply migrations or the seed to DATABASE_URL.
 *   npm run db:migrate   – runs every file in db/migrations in order (idempotent)
 *   npm run db:seed      – regenerates db/seed.sql and loads it (wipes ALL data first)
 *   npm run db:demo-extras – adds db/demo-extras.sql (demo rows for the newer modules) on top of
 *                          the seed; no wipe, safe to repeat, adds nothing if the demo school is absent
 * The seed refuses to run against a non-local database unless ALLOW_DEMO_SEED=yes,
 * so the live database can't be wiped and refilled with demo schools by accident.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";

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
  const files =
    cmd === "seed"
      ? [join("db", "seed.sql")]
      : cmd === "extras"
      ? [join("db", "demo-extras.sql")]
      : readdirSync(join("db", "migrations")).filter((f) => f.endsWith(".sql")).sort().map((f) => join("db", "migrations", f));
  if (schema) await sql.unsafe(`create schema if not exists ${schema}`);
  for (const f of files) {
    process.stdout.write(`→ ${f} … `);
    await sql.unsafe(readFileSync(f, "utf8"));
    console.log("ok");
  }
  if (cmd === "seed") {
    // the seed brings its own receipts, so receipt numbers continue after them
    await sql.unsafe(`select setval('receipt_no_seq', coalesce((select max(nullif(regexp_replace(receipt_no, '\\D', '', 'g'), '')::bigint) from payments), 0) + 1, false) where to_regclass('receipt_no_seq') is not null`);
  }
  await sql.end();
}
main().catch(async (e) => {
  console.error(e);
  await sql.end();
  process.exit(1);
});
