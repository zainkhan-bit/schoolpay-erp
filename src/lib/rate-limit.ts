import "server-only";
import { headers } from "next/headers";
import { asPublic, sql } from "./db";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1", "unknown"]);

/** The caller's IP address as reported by the hosting proxy. */
export async function clientIp() {
  const h = await headers();
  return (h.get("x-real-ip") ?? (h.get("x-forwarded-for") ?? "").split(",")[0] ?? "").trim() || "unknown";
}

/**
 * Fixed-window rate limit kept in Postgres so it holds across server instances.
 * Returns true when the request is allowed; false once `max` hits were used in the last `windowSec` seconds.
 */
export async function rateLimit(key: string, max: number, windowSec: number) {
  // Local test servers set RATE_LIMITS=off so the browser test suite can sign in many times from this machine;
  // requests from any other address are still limited.
  if (process.env.RATE_LIMITS === "off" && LOOPBACK.has(await clientIp())) return true;
  // Counters belong to no school and must also work before anyone is signed in.
  const [r] = await asPublic(() => sql<{ hits: number }[]>`
    insert into rate_limits as rl (key, window_start, hits) values (${key}, now(), 1)
    on conflict (key) do update set
      hits = case when rl.window_start < now() - make_interval(secs => ${windowSec}) then 1 else rl.hits + 1 end,
      window_start = case when rl.window_start < now() - make_interval(secs => ${windowSec}) then now() else rl.window_start end
    returning hits`);
  // Occasionally clear out old windows so the table stays small.
  if (Math.random() < 0.01) await asPublic(() => sql`delete from rate_limits where window_start < now() - interval '1 day'`);
  return r.hits <= max;
}

/** Counts one failure against `key` and returns how many there were in the window. Unlike a rate limit this is only for things that went wrong. */
export async function countFailure(key: string, windowSec: number) {
  const [r] = await asPublic(() => sql<{ hits: number }[]>`
    insert into rate_limits as rl (key, window_start, hits) values (${key}, now(), 1)
    on conflict (key) do update set
      hits = case when rl.window_start < now() - make_interval(secs => ${windowSec}) then 1 else rl.hits + 1 end,
      window_start = now()
    returning hits`);
  return r.hits;
}
export async function failures(key: string, windowSec: number) {
  const [r] = await asPublic(() => sql<{ hits: number }[]>`select hits from rate_limits where key = ${key} and window_start >= now() - make_interval(secs => ${windowSec})`);
  return r?.hits ?? 0;
}
/** Forgets the failures under every key that starts with `prefix`. */
export async function forgetFailures(prefix: string) {
  await asPublic(() => sql`delete from rate_limits where starts_with(key, ${prefix})`);
}

/** Rate limit by caller IP for a named action. */
export async function limitByIp(action: string, max: number, windowSec: number) {
  return rateLimit(`${action}:ip:${await clientIp()}`, max, windowSec);
}
