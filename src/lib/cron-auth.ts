import "server-only";
import { timingSafeEqual } from "node:crypto";

/** Vercel Cron (or any scheduler) calls with "Authorization: Bearer $CRON_SECRET". */
export function cronAuthorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  const got = req.headers.get("authorization") ?? "";
  const want = `Bearer ${secret}`;
  return Boolean(secret) && got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
