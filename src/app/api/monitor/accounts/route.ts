import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { workflowAuthorized } from "@/lib/cron-auth";
import { asAuth, sql } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Gives the two accounts of the synthetic monitoring school a new random password and tells it to the monitor (.github/workflows/monitor.yml),
 * so there is no password to store. It can't touch any other account: the school, the addresses and the roles are fixed here.
 */
export async function POST(req: Request) {
  if (!(await workflowAuthorized(req, "monitor.yml"))) return Response.json({ error: "unauthorized" }, { status: 401 });
  const password = randomBytes(24).toString("base64url"), hash = await bcrypt.hash(password, 12);
  const changed = await asAuth(() => sql`update users u set password_hash = ${hash}, failed_logins = 0, locked_until = null from schools s
    where s.id = u.school_id and s.slug = 'schoolpay-monitoring' and u.status = 'active'
      and (u.email, u.role::text) in (('parent@monitor.schoolpay.invalid', 'parent'), ('accountant@monitor.schoolpay.invalid', 'accountant'))`);
  if (changed.count !== 2) return Response.json({ error: "the monitoring school is missing" }, { status: 404 });
  return Response.json({ password }, { headers: { "cache-control": "no-store" } });
}
