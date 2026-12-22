import { asPublic, sql } from "@/lib/db";
import { jobHealth } from "@/lib/jobs";

export const dynamic = "force-dynamic";

/** Liveness and database check for uptime monitors. Reveals no configuration or data. */
export async function GET() {
  const started = Date.now();
  try {
    // "off" means the website's database role can still step around the school isolation policies (docs/TENANT_ISOLATION.md).
    const [role] = await asPublic(() => sql<{ enforced: boolean }[]>`select not (rolbypassrls or rolsuper) as enforced from pg_roles where rolname = current_user`);
    // A scheduler that stopped is a problem an uptime monitor can catch: families' payments wait for these jobs.
    const late = (await asPublic(jobHealth)).filter((j) => j.state !== "ok").map((j) => j.job);
    return Response.json({ status: "ok", db: "ok", jobs: late.length ? "late" : "ok", late, isolation: role?.enforced ? "enforced" : "off", latencyMs: Date.now() - started }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ status: "degraded", db: "unreachable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
