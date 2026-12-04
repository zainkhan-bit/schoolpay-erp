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
import { REPORTS } from "@/lib/reports";
import { saveSchedule } from "./actions";

export const metadata: Metadata = { title: "Reports · School Pay" };
type Schedule = { active: boolean; day: string; time: string; reports: string[]; recipients: string[] };

export default async function ReportsPage({ searchParams }: PageProps<"/admin/reports">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const [[k], [sched]] = await Promise.all([
    sql<{ att_marks: number; att_present: number; invoiced: number; collected: number; admissions: number; marks: number; entered: number; marking: boolean }[]>`
      select (select count(*) from attendance where school_id = ${user.schoolId} and on_date >= date_trunc('month', current_date))::int as att_marks,
        (select count(*) from attendance where school_id = ${user.schoolId} and on_date >= date_trunc('month', current_date) and status in ('present','late'))::int as att_present,
        (select coalesce(sum(amount - discount + fine), 0) from invoices where school_id = ${user.schoolId} and status <> 'void' and issued_on >= date_trunc('month', current_date)) as invoiced,
        (select coalesce(sum(paid), 0) from invoices where school_id = ${user.schoolId} and status <> 'void' and issued_on >= date_trunc('month', current_date)) as collected,
        (select count(*) from applications where school_id = ${user.schoolId} and status = 'approved' and coalesce(reviewed_at, submitted_at) >= date_trunc('month', current_date))::int as admissions,
        (select count(*) from exam_marks m join exams e on e.id = m.exam_id where e.school_id = ${user.schoolId} and e.status = 'marking')::int as marks,
        (select count(m.marks) from exam_marks m join exams e on e.id = m.exam_id where e.school_id = ${user.schoolId} and e.status = 'marking')::int as entered,
        exists (select 1 from exams where school_id = ${user.schoolId} and status = 'marking') as marking`,
    sql<{ value: Schedule }[]>`select value from school_settings where school_id = ${user.schoolId} and key = 'scheduled_report'`,
  ]);
  const s: Schedule = sched?.value ?? { active: true, day: "Monday", time: "06:00", reports: ["attendance", "fees", "admissions"], recipients: ["Principal", "Vice Principal"] };
  const month = new Date().toLocaleString("en-GB", { month: "long", year: "numeric" });
  return (
    <>
      <PageHeader title="Reports" subtitle="Role-scoped exports with date and class filters" />
      {sp.scheduled && <div className="mb-4"><Notice>Scheduled report saved.</Notice></div>}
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
            <CardHeader title="Scheduled report" subtitle="Monday management pack" action={<Badge tone={s.active ? "mint" : "gray"}>{s.active ? "Active" : "Paused"}</Badge>} />
            <form action={saveSchedule} className="mt-4 space-y-3">
              <label className="flex items-center gap-2 text-[12px] font-bold"><input type="checkbox" name="active" defaultChecked={s.active} /> Send automatically</label>
              <div className="grid grid-cols-2 gap-3">
                <FormField label="Day" name="day"><Select id="day" name="day" defaultValue={s.day}>{["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((d) => <option key={d}>{d}</option>)}</Select></FormField>
                <FormField label="Time" name="time"><Input id="time" name="time" type="time" defaultValue={s.time} /></FormField>
              </div>
              <fieldset className="space-y-1 text-[12px]"><legend className="mb-1 text-[10px] font-bold text-muted uppercase">Include</legend>
                {REPORTS.map((r) => <label key={r.key} className="flex items-center gap-2"><input type="checkbox" name="reports" value={r.key} defaultChecked={s.reports.includes(r.key)} /> {r.title}</label>)}
              </fieldset>
              <FormField label="Send to" name="recipients" hint="comma separated"><Input id="recipients" name="recipients" defaultValue={s.recipients.join(", ")} /></FormField>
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
