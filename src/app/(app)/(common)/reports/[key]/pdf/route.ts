import { bounded } from "@/lib/bounded";
import { permittedReportFilters } from "@/lib/report-access";
import { audit, getUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { rangeText } from "@/components/ui/filter-bar";
import { buildReportPdf } from "@/lib/pdf-report";
import { readReportFilters, reportFor } from "@/lib/reports";

export const GET = bounded(async (req: Request, { params }: { params: Promise<{ key: string }> }) => {
  const user = await getUser();
  const def = reportFor((await params).key);
  if (!user?.schoolId || !def || !def.roles.includes(user.role)) return new Response("Forbidden", { status: 403 });
  const { filters, range } = await readReportFilters(user.schoolId, Object.fromEntries(new URL(req.url).searchParams));
  const f = await permittedReportFilters(user, filters);
  if (!f) return new Response("Forbidden", { status: 403 });
  if (range.error) return new Response(range.error, { status: 400 });
  const [res, [school]] = await Promise.all([def.run(user.schoolId, f), sql<{ name: string }[]>`select name from schools where id = ${user.schoolId}`]);
  const bytes = await buildReportPdf({ school: school?.name ?? "School", title: def.title, period: rangeText(range), generatedBy: user.name, ...res });
  await audit(user, "report.exported", "report", def.key, { ...f, format: "pdf" });
  return new Response(Buffer.from(bytes), { headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${def.key}-${range.from || range.to ? `${f.from}-to-${f.to}` : "all-time"}.pdf"` } });
});
