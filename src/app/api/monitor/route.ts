import { bearer } from "@/lib/cron-auth";
import { serviceChecks } from "@/lib/monitor";
import { DB_CHECK_MS, within } from "@/lib/monitor-core";

export const dynamic = "force-dynamic";

/** Details for the outside monitor (scripts/monitor.mjs), with "Authorization: Bearer $MONITOR_SECRET". */
export async function GET(req: Request) {
  if (!bearer(req, process.env.MONITOR_SECRET)) return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    return Response.json({ checks: await within(DB_CHECK_MS * 2, serviceChecks()) }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503 });
  }
}
