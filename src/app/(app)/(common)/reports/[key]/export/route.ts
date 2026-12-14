import { permittedReportFilters } from "@/lib/report-access";
import { audit, getUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { parseFilters, reportFor } from "@/lib/reports";

export async function GET(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const user = await getUser();
  const def = reportFor((await params).key);
  if (!user?.schoolId || !def || !def.roles.includes(user.role)) return new Response("Forbidden", { status: 403 });
  const f = await permittedReportFilters(user, parseFilters(Object.fromEntries(new URL(req.url).searchParams)));
  if (!f) return new Response("Forbidden", { status: 403 });
  const res = await def.run(user.schoolId, f);
  await audit(user, "report.exported", "report", def.key, f);
  return new Response(toCsv(res.columns, res.rows), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${def.key}-${f.from}-to-${f.to}.csv"` } });
}
