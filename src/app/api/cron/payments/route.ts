import { scheduler } from "@/lib/cron-auth";
import { runJob } from "@/lib/jobs";
import { recheckDue } from "@/lib/online-payments";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Asks providers about attempts that are still open. Safe to call as often as every minute. */
export async function GET(req: Request) {
  const by = await scheduler(req);
  if (!by) return Response.json({ error: "unauthorized" }, { status: 401 });
  return Response.json(await runJob("payments", by, async () => ({ checked: await recheckDue(40) })));
}
