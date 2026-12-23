import "server-only";
import { asPublic, sql } from "./db";
import { jobHealth } from "./jobs";
import { backupChecks, signalChecks, uploadChecks, type BackupSignals, type Check, type Signals, type UploadSignals } from "./monitor-core";

/** Every internal check, for the outside monitor and the platform health page. Counts, times and route patterns only. */
export async function serviceChecks(): Promise<Check[]> {
  const [jobs, [{ s }], [{ u, b }], [role]] = await asPublic(() => Promise.all([
    jobHealth(),
    sql<{ s: Signals }[]>`select service_signals() as s`,
    sql<{ u: UploadSignals; b: BackupSignals }[]>`select upload_signals() as u, backup_signals() as b`,
    sql<{ enforced: boolean }[]>`select not (rolbypassrls or rolsuper) as enforced from pg_roles where rolname = current_user`,
  ]));
  // Expected from the first good backup on, so nobody has to remember a setting. BACKUPS_EXPECTED=1 expects them before that, 0 never.
  const backups = process.env.BACKUPS_EXPECTED ? process.env.BACKUPS_EXPECTED === "1" : s.backup_verified !== null;
  return [
    ...jobs.map((j) => ({ key: `job-${j.job}`, label: j.label, ok: j.state === "ok", detail: `${j.state === "never" ? "Has not run yet" : j.state === "late" ? "Late" : "On time"}, expected ${j.every}`, route: j.path, since: j.lastOk?.toISOString() ?? null })),
    ...signalChecks(s, { backups, now: new Date() }),
    ...(backups ? backupChecks(b) : []),
    ...uploadChecks(u),
    // Not an outage: the website's database role can still step around the school isolation policies (docs/TENANT_ISOLATION.md).
    { key: "isolation", label: "School isolation in the database", ok: Boolean(role?.enforced), detail: role?.enforced ? "Enforced" : "The database role bypasses it" },
  ];
}
