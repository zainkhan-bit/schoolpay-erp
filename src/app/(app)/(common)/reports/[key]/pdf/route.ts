import { permittedReportFilters } from "@/lib/report-access";
import { audit, getUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { date } from "@/lib/format";
import { buildReportPdf } from "@/lib/pdf-report";
import { parseFilters, reportFor } from "@/lib/reports";

export async function GET(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const user = await getUser();
  const def = reportFor((await params).key);
  if (!user?.schoolId || !def || !def.roles.includes(user.role)) return new Response("Forbidden", { status: 403 });
  const f = await permittedReportFilters(user, parseFilters(Object.fromEntries(new URL(req.url).searchParams)));
  if (!f) return new Response("Forbidden", { status: 403 });
  const [res, [school]] = await Promise.all([def.run(user.schoolId, f), sql<{ name: string }[]>`select name from schools where id = ${user.schoolId}`]);
  const bytes = await buildReportPdf({ school: school?.name ?? "School", title: def.title, period: `${date(f.from)} - ${date(f.to)}`, generatedBy: user.name, ...res });
  await audit(user, "report.exported", "report", def.key, { ...f, format: "pdf" });
  return new Response(Buffer.from(bytes), { headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${def.key}-${f.from}-to-${f.to}.pdf"` } });
}
