import "server-only";
import { timingSafeEqual } from "node:crypto";

/** True for "Authorization: Bearer <secret>". Without a configured secret nobody gets in. */
export function bearer(req: Request, secret: string | undefined) {
  const got = Buffer.from(req.headers.get("authorization") ?? ""), want = Buffer.from(`Bearer ${secret}`);
  return Boolean(secret) && got.length === want.length && timingSafeEqual(got, want);
}
/** Vercel Cron (or any scheduler) calls with "Authorization: Bearer $CRON_SECRET". */
export const cronAuthorized = (req: Request) => bearer(req, process.env.CRON_SECRET);
