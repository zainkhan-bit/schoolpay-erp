import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { RecordList, RecordRow } from "@/components/ui/list";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { pct, pkr } from "@/lib/format";
import { getSetting } from "@/lib/settings";
import { getReportOccurrence, listReportRecipients } from "@/lib/scheduled-reports";
import { describeReportDelivery, REPORT_DAYS, reportScheduleSchema, type ReportSchedule } from "@/lib/scheduled-report-core";
import { REPORTS } from "@/lib/reports";
import { saveSchedule } from "./actions";

export const metadata: Metadata = { title: "Reports · School Pay" };


export default async function ReportsPage({ searchParams }: PageProps<"/admin/reports">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const [[k], [sched], localization, recipients, runs, [lastSent], channels] = await Promise.all([
    sql<{ att_marks: number; att_present: number; invoiced: number; collected: number; admissions: number; marks: number; entered: number; marking: boolean }[]>`
      with att as (select count(*)::int as att_marks, count(*) filter (where status in ('present','late'))::int as att_present
          from attendance where school_id = ${user.schoolId} and on_date >= date_trunc('month', current_date)),
        inv as (select coalesce(sum(amount - discount + fine), 0) as invoiced, coalesce(sum(paid), 0) as collected
          from invoices where school_id = ${user.schoolId} and status <> 'void' and issued_on >= date_trunc('month', current_date)),
        mk as (select count(*)::int as marks, count(m.marks)::int as entered from exam_marks m join exams e on e.id = m.exam_id where e.school_id = ${user.schoolId} and e.status = 'marking')
      select att.*, inv.*, mk.*,
        (select count(*) from applications where school_id = ${user.schoolId} and status = 'approved' and coalesce(reviewed_at, submitted_at) >= date_trunc('month', current_date))::int as admissions,
        exists (select 1 from exams where school_id = ${user.schoolId} and status = 'marking') as marking
      from att, inv, mk`,
    sql<{ value: unknown }[]>`select value from school_settings where school_id = ${user.schoolId} and key = 'scheduled_report'`,
    getSetting(user.schoolId, "localization"),
    listReportRecipients(user.schoolId),
    sql<{ id: number; scheduled_for: Date; statuses: string[] }[]>`
      select r.id, r.scheduled_for, array(select d.status from notification_deliveries d where d.report_run_id = r.id order by d.id) as statuses
      from scheduled_report_runs r where r.school_id = ${user.schoolId} order by r.scheduled_for desc limit 5`,
    sql<{ at: Date | null }[]>`select max(d.sent_at) as at from notification_deliveries d
      join scheduled_report_runs r on r.id = d.report_run_id where r.school_id = ${user.schoolId} and d.status = 'sent'`,
    getSetting(user.schoolId, "notifications"),
  ]);
  const parsed = reportScheduleSchema.safeParse(sched?.value);
  const s: ReportSchedule = parsed.success ? parsed.data : { active: false, day: "Monday", time: "06:00", reports: ["attendance", "fees", "admissions"], recipientIds: [] };
  const occurrence = await getReportOccurrence(s, localization.timezone);
  const stamp = (value: Date) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: occurrence.timezone }).format(value);
  const selectedNames = recipients.filter((recipient) => s.recipientIds.includes(recipient.id)).map((recipient) => recipient.name);
  const month = new Date().toLocaleString("en-GB", { month: "long", year: "numeric" });
  return (
    <>
      <PageHeader title="Reports" subtitle="Role-scoped exports with date and class filters" />
      {sp.scheduled && <div className="mb-4"><Notice>Scheduled report saved.</Notice></div>}
      {sp.scheduleError && <Notice tone="coral">{sp.scheduleError === "recipients" ? "Choose active recipients with access to every selected report." : "Choose a valid day and time, at least one report, and recipients before enabling delivery."}</Notice>}
      <StatGrid>
        <StatCard label="Attendance" value={pct(k.att_present, k.att_marks)} note="Current month" />
        <StatCard label="Fee recovery" value={pct(k.collected, k.invoiced, 0)} note={`${pkr(k.collected, { compact: true })} collected`} tone="blue" />
        <StatCard label="New admissions" value={k.admissions} note={month} tone="amber" />
        <StatCard label="Result readiness" value={k.marking ? pct(k.entered, k.marks, 0) : "—"} note={k.marking ? "Current exam marks" : "No exam in marking"} tone="coral" />
      </StatGrid>
      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="p-5">
          <CardHeader title="Report center" subtitle="Open a report to filter by date and class, then export or print" />
          <RecordList>
            {REPORTS.map((r) => {
              const pending = r.key === "exams" && k.marking && k.entered < k.marks;
              return (
                <RecordRow key={r.key} item={r.title} detail={r.detail} status={pending ? <Badge tone="amber">Pending</Badge> : <Badge>Ready</Badge>}
                  action={<span className="flex justify-end gap-3"><Link className="text-[11px] font-bold text-brand hover:underline" href={`/reports/${r.key}`}>{pending ? "Prepare →" : "Open →"}</Link><Link className="text-[11px] font-bold text-muted hover:underline" href={`/reports/${r.key}/export`}>CSV</Link></span>} />
              );
            })}
          </RecordList>
        </Card>
        <div className="space-y-6">
          <Card className="p-5">
            <CardHeader title="Scheduled report" subtitle={`Weekly · ${occurrence.timezone}`} action={<Badge tone={s.active ? "mint" : "gray"}>{s.active ? "Active" : sched ? "Paused" : "Not configured"}</Badge>} />
            {!channels.email && <Notice tone="amber">School email is turned off. Enable school email to send future scheduled reports.</Notice>}
            {s.legacyRecipients && <Notice tone="amber">Choose verified school accounts before re-enabling this schedule.</Notice>}
            <dl className="mt-3 space-y-2 text-xs">
              <div><dt className="font-bold">Recipients</dt><dd>{selectedNames.join(", ") || "None selected"}</dd></div>
              <div><dt className="font-bold">Next run</dt><dd>{s.active && channels.email ? stamp(occurrence.next) : "—"}</dd></div>
              <div><dt className="font-bold">Last email sent</dt><dd>{lastSent?.at ? stamp(lastSent.at) : "—"}</dd></div>
            </dl>
            {runs.length > 0 && <div className="mt-3 text-xs"><p className="font-bold">Recent runs</p><ul className="space-y-1">
              {runs.map((run) => <li key={run.id}><Link className="underline" href={`/reports/scheduled/${run.id}`}>{stamp(run.scheduled_for)}</Link> · {describeReportDelivery(run.statuses)}</li>)}
            </ul></div>}
            <form action={saveSchedule} className="mt-4 space-y-3">
              <label className="flex items-center gap-2 text-[12px] font-bold"><input type="checkbox" name="active" defaultChecked={s.active} /> Send automatically</label>
              <div className="grid grid-cols-2 gap-3">
                <FormField label="Day" name="day"><Select id="day" name="day" defaultValue={s.day}>{REPORT_DAYS.map((d) => <option key={d}>{d}</option>)}</Select></FormField>
                <FormField label="Time" name="time"><Input id="time" name="time" type="time" defaultValue={s.time} /></FormField>
              </div>
              <fieldset className="space-y-1 text-[12px]"><legend className="mb-1 text-[10px] font-bold text-muted uppercase">Include</legend>
                {REPORTS.filter((r) => r.roles.includes("school_admin")).map((r) => <label key={r.key} className="flex items-center gap-2"><input type="checkbox" name="reports" value={r.key} defaultChecked={s.reports.includes(r.key)} /> {r.title}</label>)}
              </fieldset>
              <fieldset className="max-h-44 overflow-auto text-xs">
                <legend className="font-bold">Send to school accounts</legend>
                {recipients.filter((recipient) => REPORTS.some((report) => report.roles.includes(recipient.role))).map((recipient) =>
                  <label key={recipient.id} className="flex min-h-9 items-center gap-2"><input type="checkbox" name="recipients" value={recipient.id} defaultChecked={s.recipientIds.includes(recipient.id)} />{recipient.name} · {recipient.role.replaceAll("_", " ")}{recipient.by_email ? "" : " · in the app only"}</label>
                )}
              </fieldset>
              <SubmitButton className="w-full" pendingText="Saving…">Save schedule</SubmitButton>
            </form>
          </Card>
          <Card className="p-5">
            <CardHeader title="Export options" />
            <ul className="mt-3 space-y-2 text-[12px] text-muted">
              <li>• CSV export on every report (opens in Excel)</li><li>• Print or save as PDF from the report view</li><li>• Exports are written to the audit log</li>
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
