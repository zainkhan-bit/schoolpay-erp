/** The scheduled jobs, how often each should run and after how many minutes without a good run it counts as late. */
export const JOBS = {
  payments: { label: "Payment rechecks", path: "/api/cron/payments", every: "every 5 minutes", lateAfter: 30 },
  notifications: { label: "Messages and scheduled reports", path: "/api/cron/notifications", every: "every 5 minutes, at least daily", lateAfter: 26 * 60 },
  subscriptions: { label: "Subscriptions and late fees", path: "/api/cron/subscriptions", every: "daily", lateAfter: 26 * 60 },
  uploads: { label: "Upload scans", path: "/api/cron/uploads", every: "every 5 minutes", lateAfter: 30 },
} as const;
export type JobName = keyof typeof JOBS;

export function jobState(job: JobName, lastOk: Date | null, now: Date): "ok" | "late" | "never" {
  if (!lastOk) return "never";
  return now.getTime() - lastOk.getTime() > JOBS[job].lateAfter * 60_000 ? "late" : "ok";
}
