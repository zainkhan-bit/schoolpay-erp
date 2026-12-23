import { z } from "zod";
import { workflowAuthorized } from "@/lib/cron-auth";
import { asWorker, sql } from "@/lib/db";
import { cleanUploads, uploadQueue } from "@/lib/uploads";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const count = z.number().int().min(0).max(100_000), id = z.number().int().positive(), version = z.string().max(120);
const Step = z.discriminatedUnion("step", [
  z.object({ step: z.literal("begin") }),
  z.object({ step: z.literal("claim") }),
  z.object({ step: z.literal("settle"), id, attempts: z.number().int().positive(), version, outcome: z.union([z.object({ clean: z.literal(true) }).strict(), z.object({ clean: z.literal(false), finding: z.string().min(1).max(120) }).strict(), z.object({ error: z.string().min(1).max(120) }).strict()]) }),
  z.object({ step: z.literal("finish"), run: id, ok: z.boolean(), version, done: z.object({ clean: count, blocked: count, retry: count, failed: count }).nullable() }),
]);

/**
 * For the scanner that GitHub runs (.github/workflows/scan-uploads.yml): it fetches one waiting file at a time and brings the result back.
 * Only that workflow on the main branch gets in, proved by GitHub's signature, so no database password leaves the website.
 */
export async function POST(req: Request) {
  if (!(await workflowAuthorized(req, "scan-uploads.yml"))) return Response.json({ error: "unauthorized" }, { status: 401 });
  const parsed = Step.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid" }, { status: 400 });
  const s = parsed.data, headers = { "cache-control": "no-store" };
  if (s.step === "begin") {
    const [{ id: run }] = await asWorker(() => sql<{ id: number }[]>`insert into job_runs (job) values ('uploads') returning id`);
    return Response.json({ run }, { headers });
  }
  if (s.step === "claim") {
    const file = await uploadQueue.claim();
    if (!file) return new Response(null, { status: 204, headers });
    return new Response(new Uint8Array(file.data ?? []), { headers: { ...headers, "content-type": "application/octet-stream", "x-content-type-options": "nosniff", "content-disposition": "attachment", "x-upload-id": String(file.id), "x-upload-attempts": String(file.attempts) } });
  }
  if (s.step === "settle") return Response.json({ state: await uploadQueue.settle(s, s.outcome, s.version) }, { headers });
  const result = { ...s.done, cleaned: await cleanUploads(), scanner: s.version, by: "github" };
  await asWorker(() => sql`update job_runs set finished_at = now(), ok = ${s.ok}, result = ${sql.json(result as never)} where id = ${s.run} and job = 'uploads' and finished_at is null`);
  return Response.json({}, { headers });
}
