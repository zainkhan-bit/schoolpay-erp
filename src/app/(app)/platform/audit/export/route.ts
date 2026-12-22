import { bounded } from "@/lib/bounded";
import { NextResponse } from "next/server";
import { audit, requireUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { sql } from "@/lib/db";
import { auditFilter } from "../filter";

export const GET = bounded(async (req: Request) => {
  const user = await requireUser(["super_admin"]);
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const { where } = auditFilter(sp);
  const rows = await sql<{ created_at: string; school: string | null; actor: string | null; action: string; entity: string; entity_id: string; severity: string; ip: string | null; details: unknown }[]>`
    select a.created_at::text, s.name as school, u.name as actor, a.action, a.entity, a.entity_id, a.severity, a.ip, a.details
    from audit_log a left join users u on u.id = a.user_id left join schools s on s.id = a.school_id ${where} order by a.created_at desc limit 10000`;
  await audit({ id: user.id, schoolId: null }, "audit.exported", "audit_log", "", { rows: rows.length, ...sp }, "warning");
  const csv = toCsv(["Time", "School", "User", "Action", "Entity", "Entity ID", "Severity", "IP", "Details"], rows.map((r) => [r.created_at, r.school ?? "Platform", r.actor ?? "System", r.action, r.entity, r.entity_id, r.severity, r.ip, JSON.stringify(r.details)]));
  return new NextResponse(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="audit-log.csv"` } });
});
