import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { Card } from "@/components/ui/card";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { resolveScheduledReports } from "@/lib/scheduled-reports";

export default async function ScheduledReportPage({ params }: PageProps<"/reports/scheduled/[id]">) {
  const user = await requireSchoolUser();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const [run] = await sql<{ date_from: string; date_to: string; report_keys: string[] }[]>`
    select r.date_from::text, r.date_to::text, r.report_keys
    from scheduled_report_runs r
    where r.id = ${id} and r.school_id = ${user.schoolId}
      and (${user.role === "school_admin"} or exists (
        select 1 from notification_deliveries d where d.report_run_id = r.id and d.user_id = ${user.id}
      ) or exists (select 1 from notifications n where n.user_id = ${user.id} and n.category = 'reports' and n.link = '/reports/scheduled/' || r.id))`;
  if (!run) notFound();
  const reports = resolveScheduledReports(run.report_keys).filter((report) => report.roles.includes(user.role));
  if (!reports.length) notFound();
  const dates = new URLSearchParams({ from: run.date_from, to: run.date_to });
  return <>
    <PageHeader title="Weekly reports" subtitle={`${run.date_from} to ${run.date_to}`} />
    <Card className="p-5"><ul className="space-y-4">
      {reports.map((report) => <li key={report.key}><Link className="font-bold text-brand underline" href={`/reports/${report.key}?${dates}`}>{report.title}</Link></li>)}
    </ul></Card>
  </>;
}
