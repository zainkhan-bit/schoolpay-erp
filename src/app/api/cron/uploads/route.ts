import { scheduler } from "@/lib/cron-auth";
import { runJob } from "@/lib/jobs";
import { scannerFromEnv } from "@/lib/scan-core";
import { cleanUploads, scanUploads } from "@/lib/uploads";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Scans waiting uploads and applies the retention rules. Only useful where this server can reach a scanner; otherwise run scripts/scan-worker.ts. */
export async function GET(req: Request) {
  const by = await scheduler(req);
  if (!by) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!scannerFromEnv()) return Response.json({ error: "no scanner configured" }, { status: 503 });
  return Response.json(await runJob("uploads", by, async () => ({ ...(await scanUploads({ limit: 30 })), cleaned: await cleanUploads() })));
}
