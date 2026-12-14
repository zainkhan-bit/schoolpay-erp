import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Liveness and database check for uptime monitors. Reveals no configuration or data. */
export async function GET() {
  const started = Date.now();
  try {
    await sql`select 1`;
    return Response.json({ status: "ok", db: "ok", latencyMs: Date.now() - started }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ status: "degraded", db: "unreachable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
