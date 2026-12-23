import { scheduler } from "@/lib/cron-auth";
import { asWorker, sql, withSchool } from "@/lib/db";
import { runJob } from "@/lib/jobs";
import { runSubscriptionLifecycle } from "@/lib/subscription";
import { forgetOldTelemetry } from "@/lib/telemetry";
import { applyLateFees } from "@/lib/finance";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Daily: subscription lifecycle (renewal invoices, past due, expiry → read-only) and school late fees. */
export async function GET(req: Request) {
  const by = await scheduler(req);
  if (!by) return Response.json({ error: "unauthorized" }, { status: 401 });
  return Response.json(await runJob("subscriptions", by, daily));
}

async function daily() {
  const subscriptions = await asWorker(runSubscriptionLifecycle);
  const schools = await asWorker(() => sql<{ id: number }[]>`select id from schools where status <> 'suspended'`);
  let lateFees = 0;
  for (const s of schools) lateFees += await withSchool(s.id, () => applyLateFees(s.id));
  await forgetOldTelemetry();
  await asWorker(() => sql`insert into audit_log (school_id, user_id, action, entity, entity_id, details, severity, ip) values (null, null, 'cron.daily', 'platform', '', ${sql.json({ ...subscriptions, lateFees })}, 'info', '')`);
  return { ...subscriptions, lateFees };
}
