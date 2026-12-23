import "server-only";
import { asWorker, sql } from "./db";
import type { Scheduler } from "./cron-auth";
import { jobState, JOBS, type JobName } from "./jobs-core";

/** Runs a scheduled job and records the run and who started it, so a scheduler that stops or a job that keeps failing is noticed. */
export async function runJob<T extends object>(job: JobName, by: Scheduler, fn: () => Promise<T>): Promise<T> {
  const [{ id }] = await asWorker(() => sql<{ id: number }[]>`insert into job_runs (job) values (${job}) returning id`);
  try {
    const result = await fn();
    await asWorker(() => sql`update job_runs set finished_at = now(), ok = true, result = ${sql.json({ ...result, by } as never)} where id = ${id}`);
    return result;
  } catch (e) {
    await asWorker(() => sql`update job_runs set finished_at = now(), ok = false, result = ${sql.json({ error: e instanceof Error ? e.name : "Error", by })} where id = ${id}`);
    throw e;
  } finally {
    await asWorker(() => sql`delete from job_runs where job = ${job} and started_at < now() - interval '30 days'`);
  }
}

export async function jobHealth() {
  const rows = await sql<{ job: JobName; last_ok: Date | null; last_started: Date | null; failed_since: number }[]>`select * from job_health()`;
  return (Object.keys(JOBS) as JobName[]).map((job) => {
    const r = rows.find((x) => x.job === job), lastOk = r?.last_ok ?? null;
    return { job, ...JOBS[job], lastOk, lastStarted: r?.last_started ?? null, failedSince: r?.failed_since ?? 0, state: jobState(job, lastOk, new Date()) };
  });
}
