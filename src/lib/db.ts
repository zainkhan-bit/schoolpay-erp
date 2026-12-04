import "server-only";
import postgres from "postgres";

declare global {
  var __schoolpaySql: postgres.Sql | undefined;
}

function create() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. See .env.example.");
  return postgres(url, {
    max: 10,
    idle_timeout: 20,
    prepare: !url.includes("pooler.supabase.com:6543"), // transaction pooler can't use prepared statements
    ssl: /supabase\.(co|com)/.test(url) ? "require" : undefined,
    onnotice: () => {},
    // Optional dedicated schema, e.g. DB_SCHEMA=schoolpay when sharing a Supabase project with other apps.
    connection: process.env.DB_SCHEMA ? { search_path: `${process.env.DB_SCHEMA},public,extensions` } : {},
    transform: { undefined: null },
    types: {
      // return numerics and bigints as JS numbers (amounts here are well within range)
      numeric: { to: 1700, from: [1700], serialize: (x: number) => String(x), parse: (x: string) => Number(x) },
      bigint: { to: 20, from: [20], serialize: (x: number) => String(x), parse: (x: string) => Number(x) },
    },
  });
}

/** Shared connection pool (reused across hot reloads in dev). */
export const sql: postgres.Sql = globalThis.__schoolpaySql ?? create();
if (process.env.NODE_ENV !== "production") globalThis.__schoolpaySql = sql;
