import { bounded } from "@/lib/bounded";
import { permittedReportFilters } from "@/lib/report-access";
import { audit, getUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { readReportFilters, reportFor } from "@/lib/reports";

export const GET = bounded(async (req: Request, { params }: { params: Promise<{ key: string }> }) => {
  const user = await getUser();
  const def = reportFor((await params).key);
  if (!user?.schoolId || !def || !def.roles.includes(user.role)) return new Response("Forbidden", { status: 403 });
  const { filters, range } = await readReportFilters(user.schoolId, Object.fromEntries(new URL(req.url).searchParams));
  const f = await permittedReportFilters(user, filters);
  if (!f) return new Response("Forbidden", { status: 403 });
  if (range.error) return new Response(range.error, { status: 400 });
  const res = await def.run(user.schoolId, f);
  await audit(user, "report.exported", "report", def.key, f);
  return new Response(toCsv(res.columns, res.rows), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${def.key}-${range.from || range.to ? `${f.from}-to-${f.to}` : "all-time"}.csv"` } });
});
