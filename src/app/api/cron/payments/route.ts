import { cronAuthorized } from "@/lib/cron-auth";
import { recheckDue } from "@/lib/online-payments";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Asks providers about attempts that are still open. Safe to call as often as every minute, with "Authorization: Bearer $CRON_SECRET". */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return Response.json({ error: "unauthorized" }, { status: 401 });
  return Response.json({ checked: await recheckDue(40) });
}
