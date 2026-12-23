import "server-only";
import { timingSafeEqual } from "node:crypto";
import { asPublic, hashToken, sql } from "./db";
import { fromWorkflow } from "./github-token";

/** True for "Authorization: Bearer <secret>". Without a configured secret nobody gets in. */
export function bearer(req: Request, secret: string | undefined) {
  const got = Buffer.from(req.headers.get("authorization") ?? ""), want = Buffer.from(`Bearer ${secret}`);
  return Boolean(secret) && got.length === want.length && timingSafeEqual(got, want);
}
const token = (req: Request) => req.headers.get("authorization")?.match(/^Bearer (\S+)$/)?.[1] ?? "";

/** Which workflow file of this repository is calling, proved by GitHub's own signature. */
export const workflowAuthorized = (req: Request, workflow: "monitor.yml" | "scan-uploads.yml" | "scheduled-jobs.yml") => fromWorkflow(token(req), workflow);

export type Scheduler = "database" | "github" | "secret";
/**
 * Who starts a scheduled job, or null for anybody else:
 * the scheduler inside the database with the key it made itself (the main one), GitHub's workflow (the spare one),
 * or any other scheduler, such as Vercel Cron, with CRON_SECRET.
 */
export async function scheduler(req: Request): Promise<Scheduler | null> {
  if (bearer(req, process.env.CRON_SECRET)) return "secret";
  const t = token(req);
  if (/^spk_[0-9a-f]{64}$/.test(t)) return (await asPublic(() => sql<{ ok: boolean }[]>`select scheduler_key_ok(${hashToken(t)}) as ok`))[0].ok ? "database" : null;
  return (await fromWorkflow(t, "scheduled-jobs.yml")) ? "github" : null;
}
