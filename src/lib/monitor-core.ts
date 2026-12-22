/** What counts as healthy. Pure, so the rules can be tested without a server. */
export const DB_CHECK_MS = 3000;

/** Rejects with a TimeoutError when the answer takes longer than `ms`. The work itself is not stopped. */
export function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new DOMException("Too slow", "TimeoutError")), ms); })]).finally(() => clearTimeout(timer));
}

/** Upper edges of the latency buckets in milliseconds; the last bucket holds everything slower. */
export const BUCKETS = [100, 250, 500, 1000, 3000, 10000] as const;
export const bucketOf = (ms: number) => { const i = BUCKETS.findIndex((edge) => ms <= edge); return i < 0 ? BUCKETS.length : i; };
/** The bucket edge below which the given share of answers fell. An upper estimate, because only buckets are kept. */
export function percentile(buckets: number[], share: number): number | null {
  const total = buckets.reduce((a, b) => a + b, 0);
  if (!total) return null;
  let seen = 0;
  for (let i = 0; i < buckets.length; i++) if ((seen += buckets[i]) >= total * share) return BUCKETS[i] ?? Infinity;
  return Infinity;
}

/** First part of the address and nothing after it: the rest can hold invoice numbers and ids. */
export function areaOf(url: string) {
  const parts = url.split("?")[0].split("/").filter(Boolean), first = parts[0] ?? "";
  if (first === "_next") return "assets";
  if (first === "api" && /^[a-z-]{1,30}$/.test(parts[1] ?? "")) return `api/${parts[1]}`;
  return /^[a-z-]{1,30}$/.test(first) ? first : first ? "other" : "home";
}

/** The place in our own code an error came from. The message is left out on purpose: it can quote a name, a phone number or a value. */
export function sourceOf(stack: string | undefined) {
  const line = (stack ?? "").split("\n").find((l) => /^\s+at /.test(l) && !/node:|node_modules/.test(l)) ?? "";
  return line.trim().replace(/^at /, "").replace(/\(?(file:\/\/)?\/\S*\/(\.next|src)\//, "($2/").slice(0, 160);
}
/** Error names and codes are fixed words; anything else is replaced. */
export const word = (v: unknown, max = 60) => (typeof v === "string" && /^[\w.:-]+$/.test(v) ? v.slice(0, max) : "");

export type Signals = {
  errors: number; last_error: { route: string; reference: string; at: string } | null; requests: number; failed: number; buckets: number[];
  messages_waiting: number; messages_oldest: string | null; payments_waiting: number; payments_oldest: string | null;
  backup_failed: string | null; backup_verified: string | null; restore_failed: string | null; restore_completed: string | null;
  connections: number; connections_max: number; slowest_seconds: number;
};
export type Check = { key: string; label: string; ok: boolean; detail: string; route?: string; since?: string | null; reference?: string };
export const LIMITS = { errors: 5, failedShare: 0.02, p95Ms: 3000, connectionShare: 0.8, slowSeconds: 30, backupHours: 26, restoreDays: 100 };

export function signalChecks(s: Signals, opts: { backups: boolean; now: Date }): Check[] {
  const seen = s.requests >= 50, p95 = percentile(s.buckets, 0.95), hours = (at: string | null) => (at ? (opts.now.getTime() - new Date(at).getTime()) / 3_600_000 : Infinity);
  const checks: Check[] = [
    { key: "errors", label: "Failed pages and actions", ok: s.errors < LIMITS.errors && !(seen && s.failed / s.requests > LIMITS.failedShare), detail: `${s.errors} errors, ${s.failed} of ${s.requests} requests failed in 15 minutes`, route: s.last_error?.route, since: s.last_error?.at, reference: s.last_error?.reference },
    { key: "latency", label: "Response time", ok: !(seen && p95 !== null && p95 > LIMITS.p95Ms), detail: p95 === null ? "No requests measured" : `95% of answers within ${p95 === Infinity ? "more than 10000" : p95} ms` },
    { key: "connections", label: "Database connections", ok: s.connections < s.connections_max * LIMITS.connectionShare, detail: `${s.connections} of ${s.connections_max} in use` },
    { key: "slow-query", label: "Long-running database work", ok: s.slowest_seconds < LIMITS.slowSeconds, detail: `Longest running: ${s.slowest_seconds} seconds` },
    { key: "messages", label: "Message backlog", ok: s.messages_waiting === 0, detail: `${s.messages_waiting} messages waiting for over 30 minutes`, route: "/api/cron/notifications", since: s.messages_oldest },
    { key: "payments", label: "Payment rechecks overdue", ok: s.payments_waiting === 0, detail: `${s.payments_waiting} payment attempts not asked about for over 30 minutes`, route: "/api/cron/payments", since: s.payments_oldest },
    { key: "backup-failed", label: "Backup failed", ok: !s.backup_failed, detail: s.backup_failed ? "The latest backup of a school failed" : "No failed backup", route: "backup worker", since: s.backup_failed },
    { key: "restore-failed", label: "Restore check failed", ok: !s.restore_failed, detail: s.restore_failed ? "The latest restore failed" : "No failed restore", route: "backup worker", since: s.restore_failed },
  ];
  if (opts.backups) checks.push(
    { key: "restore-drill", label: "Restore drill due", ok: hours(s.restore_completed) < LIMITS.restoreDays * 24, detail: s.restore_completed ? `Last completed ${Math.round(hours(s.restore_completed) / 24)} days ago` : "No restore drill completed yet", route: "backup worker", since: s.restore_completed },
  );
  return checks;
}

export type BackupSignals = { schools: number; missing: number; oldest: string | null; copies_failed: number };
/** Per school: one school without a backup is a problem even when all others have theirs. */
export const backupChecks = (b: BackupSignals): Check[] => [
  { key: "backup-missed", label: "Backup missed", ok: b.missing === 0, detail: b.missing ? `${b.missing} of ${b.schools} schools have no verified backup from the last ${LIMITS.backupHours} hours` : `All ${b.schools} schools have a recent verified backup`, route: "backup worker", since: b.oldest },
  { key: "backup-copy", label: "Second copy of backups", ok: b.copies_failed === 0, detail: b.copies_failed ? `${b.copies_failed} backups have no second copy` : "No failed copy", route: "backup worker" },
];

export type UploadSignals = { waiting: number; oldest: string | null; failed: number; failed_since: string | null };
/** A blocked file is the scan doing its work, so it is no alert. The school office is told about it in the app. */
export const uploadChecks = (u: UploadSignals): Check[] => [
  { key: "uploads-waiting", label: "Uploads waiting for a scan", ok: u.waiting === 0, detail: `${u.waiting} files waiting for over 30 minutes`, route: "upload scanner", since: u.oldest },
  { key: "uploads-failed", label: "Uploads that could not be scanned", ok: u.failed === 0, detail: `${u.failed} files need another scan or have to be removed`, route: "upload scanner", since: u.failed_since },
];
