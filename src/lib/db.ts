import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import postgres from "postgres";
import { TZ } from "./format";
import { Lane } from "./lane";

declare global {
  var __schoolpaySql: postgres.Sql | undefined;
  var __schoolpayConnections: Lane | undefined;
}

/**
 * The connection budget (docs/CAPACITY.md). Each process may hold `max` connections, so processes × max has to stay below what the database
 * or its pooler accepts. Vercel starts many small processes, a cluster on one machine a few large ones.
 */
const onVercel = Boolean(process.env.VERCEL);
const POOL = { max: Number(process.env.DB_POOL_MAX) || (onVercel ? 5 : 10), idle: onVercel ? 5 : 20 };
/** Milliseconds: one statement on a page, one in a job or export, a wait for a lock, a wait for a free connection. */
const LIMITS = { statement: Number(process.env.DB_STATEMENT_MS) || 15_000, long: 50_000, lock: 10_000, connection: Number(process.env.DB_WAIT_MS) || 8_000 };
const SLOW_MS = 1000;

function create() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. See .env.example.");
  return postgres(url, {
    max: POOL.max,
    idle_timeout: POOL.idle,
    connect_timeout: 10,
    max_lifetime: 30 * 60,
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

/** Work queues here instead of inside the driver, where it would wait without end. */
const connections = (globalThis.__schoolpayConnections ??= new Lane("database connections", POOL.max, LIMITS.connection));
/** One pool per process. The build holds this file several times (pages, routes, telemetry), so the pool can't live in the file. */
function getPool(): postgres.Sql {
  return (globalThis.__schoolpaySql ??= create());
}

/**
 * Whose rows a statement may touch. PostgreSQL enforces it (db/migrations/0039_tenant_isolation.sql); the settings live only as long
 * as the transaction they are made in. Without a scope the statement belongs to the signed-in session of the current request, and
 * without a session it matches no rows.
 */
type Scope = { school: number } | { scope: "auth" | "public" | "worker" };
const scopes = new AsyncLocalStorage<Scope>();
// Another scope never joins an open transaction: it would run with that transaction's rights.
const within = <T>(scope: Scope, fn: () => T | PromiseLike<T>): Promise<T> => {
  const run = () => scopes.run(scope, async () => await fn());
  return JSON.stringify(scopes.getStore()) === JSON.stringify(scope) ? run() : joined.exit(run);
};

/** One school, for work no person is doing: a job, or a provider callback after its payment attempt was found. */
export const withSchool = <T>(schoolId: number, fn: () => T | PromiseLike<T>) => within({ school: schoolId }, fn);
/** Accounts and sessions only: signing in, password reset, activation. */
export const asAuth = <T>(fn: () => T | PromiseLike<T>) => within({ scope: "auth" }, fn);
/** The public website: school names, class names, plans, and new requests. */
export const asPublic = <T>(fn: () => T | PromiseLike<T>) => within({ scope: "public" }, fn);
/** Finds work across schools (due payments, queued messages, subscriptions). Do the work itself with withSchool. */
export const asWorker = <T>(fn: () => T | PromiseLike<T>) => within({ scope: "worker" }, fn);

/** The transaction that `together` has open for the work running now. */
const joined = new AsyncLocalStorage<{ tx: postgres.TransactionSql; open: boolean }>();
const current = () => { const j = joined.getStore(); return j?.open ? j.tx : undefined; };
/**
 * Everything written inside is saved together or not at all, also by the functions it calls. Call `redirect` after it, not inside: a
 * redirect is thrown, and whatever is thrown undoes the work. Slow things such as hashing a password belong before it.
 */
export const together = <T>(fn: () => Promise<T>): Promise<T> => current() ? fn() : sql.begin(async (tx) => {
  const j = { tx, open: true };
  try { return await joined.run(j, fn); } finally { j.open = false; } // work started here that outlives it gets a connection of its own
}) as Promise<T>;

const longWork = new AsyncLocalStorage<true>();
/** Statements inside may take as long as a job's. Only for work that src/lib/bounded.ts keeps small. */
export const patient = <T>(fn: () => T | PromiseLike<T>): Promise<T> => longWork.run(true, async () => await fn());

export const SESSION_COOKIE = "sp_session";
export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

/**
 * Takes stored values out of a database error before anything can log or show it. PostgreSQL quotes them in the detail, the
 * context and the messages about unreadable input. The code, the constraint and the column stay: they are what code and operators need.
 */
export function withoutValues(e: unknown) {
  if (!(e instanceof postgres.PostgresError)) return e;
  // Stopped for taking too long or waiting for a lock: undone completely, so the person may simply try again.
  const busy = e.code === "57014" || e.code === "55P03";
  // A new error, because the driver locks the text of the old one.
  const message = /^22/.test(e.code) ? e.message.replace(/: [\s\S]*/, "") : e.message;
  const clean = new postgres.PostgresError({ ...(e as object), message, detail: undefined, where: undefined, internal_query: undefined } as never);
  if (busy) Object.assign(clean, { digest: "BUSY" });
  clean.stack = e.stack?.split(e.message).join(message);
  return clean;
}

/** The statement that gives a transaction its context. Everything in it is a checked number, a fixed word or a hex digest. */
async function enter(): Promise<string> {
  const scope = scopes.getStore(), statement = longWork.getStore() || (scope && "scope" in scope && scope.scope === "worker") ? LIMITS.long : LIMITS.statement;
  // Set in the transaction, because a transaction pooler does not keep settings made on the connection.
  // The zone matters for current_date and localtime: servers run on UTC, where a school morning before 05:00 is still yesterday.
  return `set local timezone = '${TZ}'; set local statement_timeout = ${statement}; set local lock_timeout = ${Math.min(statement, LIMITS.lock)}; set local idle_in_transaction_session_timeout = 60000; ${await context()}`;
}
async function context(): Promise<string> {
  const scope = scopes.getStore();
  if (scope && "school" in scope) {
    if (!Number.isSafeInteger(scope.school) || scope.school < 1) throw new Error("withSchool needs a school id");
    return `select app_enter_school(${scope.school})`;
  }
  if (scope) return `select app_enter_scope('${scope.scope}')`;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? `select app_enter_session('${hashToken(token)}')` : "select app_set('', null, null, '')";
}

type Runnable = postgres.PendingQuery<postgres.Row[]> & { tagged: boolean; strings: readonly string[]; handler: ((q: unknown) => unknown) & Record<string, unknown>; resolve: (rows: unknown) => void; reject: (e: unknown) => void };

/**
 * Runs one statement in its own short transaction: begin and context, the statement, commit. They are sent together, so this
 * costs about one round trip. If the context can't be set the transaction is already aborted and the statement can't run.
 *
 * The caller gets the answer only after the commit. The driver has the rows a moment earlier, and a caller who went on with them
 * could read on another connection and miss what it had just written.
 */
async function runScoped(real: postgres.Sql, q: Runnable) {
  const resolve = q.resolve.bind(q), fail = q.reject.bind(q), reject = (e: unknown) => fail(withoutValues(e));
  let lease: postgres.ReservedSql | undefined, leave: (() => void) | undefined, sent = 0;
  try {
    const context = await enter();
    leave = await connections.enter();
    sent = performance.now();
    lease = await real.reserve();
    const answer = new Promise<{ rows: unknown } | { error: unknown }>((done) => {
      q.resolve = (rows) => done({ rows });
      q.reject = (error) => done({ error });
    });
    const opened = lease.unsafe(`begin; ${context}`).execute();
    // execute() sends in a microtask. The statement has to wait its turn the same way, or it would overtake its own context.
    const send = (lease`` as unknown as Runnable).handler;
    queueMicrotask(() => send(q));
    const closed = lease.unsafe("commit").execute();
    const failed = (e: unknown) => ({ error: e });
    const [start, a, end] = await Promise.all([opened.then(() => null, failed), answer, closed.then(() => null, failed)]);
    if (start) reject(start.error);
    else if ("error" in a) reject(a.error);
    else if (end) reject(end.error);
    else resolve(a.rows);
  } catch (e) {
    reject(e);
  } finally {
    lease?.release();
    leave?.();
    const ms = Math.round(performance.now() - sent);
    // Only the fixed text of the statement: its values are separate and are never written.
    if (sent && ms > SLOW_MS) console.error(JSON.stringify({ level: "warn", event: "db.slow", ms, statement: q.tagged ? String(q.strings[0]).replace(/\s+/g, " ").trim().slice(0, 100) : "composed" }));
  }
}

/** Points a lazy query at runScoped. Queries used as fragments inside another one are never run, so this does not affect them. */
function scoped<T>(real: postgres.Sql, value: T): T {
  const q = value as unknown as Runnable;
  if (value instanceof Promise && typeof q.handler === "function") q.handler = Object.assign((x: unknown) => runScoped(real, x as Runnable), q.handler);
  return value;
}

/**
 * Shared connection pool (reused across hot reloads in dev). It connects on first use, so
 * `next build` can collect route configuration on hosts where DATABASE_URL is only set at runtime.
 */
export const sql = new Proxy(function () {} as unknown as postgres.Sql, {
  apply: (_target, _this, args) => { const tx = current(); if (tx) return (tx as unknown as (...a: unknown[]) => unknown)(...args); const real = getPool(); return scoped(real, (real as unknown as (...a: unknown[]) => unknown)(...args)); },
  get: (_target, prop) => {
    const real = getPool();
    const tx = current();
    if (prop === "begin" && tx) return (fn: (inner: postgres.TransactionSql) => unknown) => tx.savepoint((inner) => fn(inner as postgres.TransactionSql));
    if (prop === "unsafe" && tx) return tx.unsafe.bind(tx);
    if (prop === "begin") return async (fn: (tx: postgres.TransactionSql) => unknown) => {
      const context = await enter();
      return connections.run(() => real.begin(async (tx) => { await tx.unsafe(context); return fn(tx); })).catch((e) => { throw withoutValues(e); });
    };
    if (prop === "unsafe") return (...args: Parameters<postgres.Sql["unsafe"]>) => scoped(real, real.unsafe(...args));
    // These would run outside a school's context.
    if (["batch", "file", "reserve", "listen", "subscribe", "notify"].includes(String(prop))) throw new Error(`sql.${String(prop)} is not available: it has no school context`);
    const value = Reflect.get(real, prop);
    return typeof value === "function" ? value.bind(real) : value;
  },
});
