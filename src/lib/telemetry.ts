import { subscribe } from "node:diagnostics_channel";
import type { IncomingMessage, ServerResponse } from "node:http";
import { asWorker, sql } from "./db";
import { areaOf, bucketOf, BUCKETS, sourceOf, within, word } from "./monitor-core";

/** One line of JSON per event, so any log viewer can filter it. Only fixed words, counts and references go in. */
export const logEvent = (event: string, fields: Record<string, string | number>) => console.error(JSON.stringify({ level: "error", event, at: new Date().toISOString(), ...fields }));
const release = (process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.RELEASE ?? "").slice(0, 12);

let room = 60, roomUntil = 0;
/** Keeps an error with its reference. In a storm only the first 60 a minute are stored; all of them are logged. */
export async function recordError(error: unknown, request: { method?: string; headers: Record<string, string | string[] | undefined> }, context: { routePath: string; routeType: string }) {
  const e = (error ?? {}) as { name?: string; code?: string; digest?: string; stack?: string };
  const row = { digest: word(e.digest), request_id: word(request.headers["x-request-id"]), route: context.routePath.slice(0, 200), kind: word(context.routeType), name: word(e.name) || "Error", code: word(e.code), source: sourceOf(e.stack), release };
  logEvent("request.failed", { ...row, method: word(request.method) });
  if (Date.now() > roomUntil) { room = 60; roomUntil = Date.now() + 60_000; }
  if (room-- <= 0) return;
  // The database may be the very thing that failed: then the log line is all there is, and the request must not wait for it.
  await within(2000, asWorker(() => sql`insert into app_errors ${sql(row)}`)).catch(() => {});
}

type Row = { minute: string; area: string; requests: number; failed: number; total_ms: number; buckets: number[] };
const rows = new Map<string, Row>();
const started = new WeakMap<IncomingMessage, number>();

async function flush() {
  if (!rows.size) return;
  const batch = [...rows.values()];
  rows.clear();
  // Counts of a time when the database was down are lost; the outside monitor saw that time by itself.
  await asWorker(() => sql`select add_request_stats(${sql.json(batch)})`).catch(() => logEvent("telemetry.not_saved", { minutes: batch.length }));
}

/** Old counts and errors go; called by a scheduled job. */
export const forgetOldTelemetry = () => asWorker(() => sql`with a as (delete from app_errors where at < now() - interval '30 days') delete from request_stats where minute < now() - interval '14 days'`);

/** Counts answers and their times in this process and saves them twice a minute. */
export function measureRequests() {
  subscribe("http.server.request.start", (m) => { started.set((m as { request: IncomingMessage }).request, performance.now()); });
  subscribe("http.server.response.finish", (m) => {
    const { request, response } = m as { request: IncomingMessage; response: ServerResponse };
    const from = started.get(request), area = areaOf(request.url ?? "");
    if (from === undefined || area === "assets") return;
    const ms = Math.round(performance.now() - from), minute = new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString(), key = `${minute} ${area}`;
    let row = rows.get(key);
    if (!row) rows.set(key, (row = { minute, area, requests: 0, failed: 0, total_ms: 0, buckets: Array<number>(BUCKETS.length + 1).fill(0) }));
    row.requests++;
    row.total_ms += ms;
    row.buckets[bucketOf(ms)]++;
    if (response.statusCode >= 500) row.failed++;
  });
  setInterval(flush, 30_000).unref();
}
