import { asPublic } from "@/lib/db";
import { jobHealth } from "@/lib/jobs";
import { DB_CHECK_MS, within } from "@/lib/monitor-core";

export const dynamic = "force-dynamic";

/**
 * For an external uptime monitor: 200 while pages can be served, 503 when the database is unreachable or too slow to answer.
 * Public, so it says nothing about why. Details are on /api/monitor and the platform health page.
 */
export async function GET() {
  const headers = { "cache-control": "no-store" };
  try {
    const jobs = await within(DB_CHECK_MS, asPublic(jobHealth));
    // A scheduler that stopped is a problem an uptime monitor can catch: families' payments wait for these jobs.
    return Response.json({ status: "ok", db: "ok", jobs: jobs.every((j) => j.state === "ok") ? "ok" : "late" }, { headers });
  } catch (e) {
    return Response.json({ status: "down", db: e instanceof Error && e.name === "TimeoutError" ? "timeout" : "unreachable" }, { status: 503, headers: { ...headers, "retry-after": "30" } });
  }
}
