import { cronAuthorized } from "@/lib/cron-auth";
import { applyStudentRetention } from "@/lib/student-retention";
import { sql } from "@/lib/db";
import { flushDeliveries, linkBase } from "@/lib/delivery";
import { queueScheduledReports } from "@/lib/scheduled-reports";
import { deliverDueJobs } from "@/lib/notify";
import { recheckDue } from "@/lib/online-payments";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Daily backstop: runs scheduled campaigns for every school, rechecks open online payments and drains the email/WhatsApp queue.
 * Schedulers call it with "Authorization: Bearer $CRON_SECRET".
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const schools = await sql<{ school_id: number }[]>`select distinct school_id from notification_jobs where status = 'scheduled' and scheduled_for <= now()`;
  let jobs = 0;
  for (const s of schools) jobs += await deliverDueJobs(s.school_id);
  const retentionApplied = await applyStudentRetention(sql);
  const reportDeliveries = await queueScheduledReports();
  const payments = await recheckDue(20);
  const base = await linkBase();
  const started = Date.now();
  let sent = 0;
  for (let n = -1; n !== 0 && Date.now() - started < 45_000; ) sent += n = await flushDeliveries(base, 200);
  return Response.json({ jobs, payments, reportDeliveries, retentionApplied, processed: sent });
}
