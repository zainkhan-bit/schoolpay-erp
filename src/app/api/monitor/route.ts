import { bearer, workflowAuthorized } from "@/lib/cron-auth";
import { serviceChecks } from "@/lib/monitor";
import { DB_CHECK_MS, within } from "@/lib/monitor-core";

export const dynamic = "force-dynamic";

/** Details for the outside monitor (scripts/monitor.mjs), with "Authorization: Bearer $MONITOR_SECRET" or as this repository's Monitor workflow. */
export async function GET(req: Request) {
  const trusted = bearer(req, process.env.MONITOR_SECRET);
  if (!trusted && !(await workflowAuthorized(req, "monitor.yml"))) return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    const checks = await within(DB_CHECK_MS * 2, serviceChecks());
    // The workflow's log and alerts are as public as its repository, so settings of the platform itself stay on the health page.
    return Response.json({ checks: trusted ? checks : checks.filter((c) => c.key !== "isolation") }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503 });
  }
}
