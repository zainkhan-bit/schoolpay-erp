import { timingSafeEqual } from "node:crypto";
import { applyStudentRetention } from "@/lib/student-retention";
import { sql } from "@/lib/db";
import { flushDeliveries, linkBase } from "@/lib/delivery";
import { queueScheduledReports } from "@/lib/scheduled-reports";
import { deliverDueJobs } from "@/lib/notify";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Backstop for alerts: runs scheduled campaigns for every school and drains the email/WhatsApp queue.
 * Schedulers call it with "Authorization: Bearer $CRON_SECRET".
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const got = req.headers.get("authorization") ?? "";
  const want = `Bearer ${secret}`;
  if (!secret || got.length !== want.length || !timingSafeEqual(Buffer.from(got), Buffer.from(want))) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const schools = await sql<{ school_id: number }[]>`select distinct school_id from notification_jobs where status = 'scheduled' and scheduled_for <= now()`;
  let jobs = 0;
  for (const s of schools) jobs += await deliverDueJobs(s.school_id);
  const retentionApplied = await applyStudentRetention(sql);
  const reportDeliveries = await queueScheduledReports();
  const base = await linkBase();
  const started = Date.now();
  let sent = 0;
  for (let n = -1; n !== 0 && Date.now() - started < 45_000; ) sent += n = await flushDeliveries(base, 200);
  return Response.json({ jobs, reportDeliveries, retentionApplied, processed: sent });
}
