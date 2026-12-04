import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { SubmitButton } from "@/components/ui/submit";
import { correctStaffAttendance } from "@/lib/actions/staff-attendance";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { date, dateTime, todayISO } from "@/lib/format";
import { StaffAttendanceTabs } from "../tabs";

export const metadata: Metadata = { title: "Attendance corrections · School Pay" };
const FIELD: Record<string, string> = { status: "Status", check_in: "Check-in", check_out: "Check-out" };
const ERR: Record<string, string> = { employee_id: "Choose a staff member.", on_date: "Choose a past or current date.", field: "Choose what to correct.", new_value: "Enter a valid value: a status, or a time like 08:05.", reason: "Give a reason (at least 10 characters)." };

export default async function CorrectionsPage({ searchParams }: PageProps<"/hr/attendance/corrections">) {
  const user = await requireSchoolUser(["hr_officer", "school_admin"]);
  const sp = await searchParams;
  const emp = Number(sp.employee) || 0;
  const range = sp.range === "all" ? "all" : sp.range === "week" ? "week" : "month";
  const employees = await sql<{ id: number; name: string }[]>`select id, name from employees where school_id = ${user.schoolId} and status = 'active' order by name`;
  const rows = await sql<{ id: number; name: string; on_date: string; field: string; old_value: string; new_value: string; reason: string; actor: string | null; created_at: string }[]>`
    select c.id, e.name, c.on_date::text, c.field, c.old_value, c.new_value, c.reason, u.name as actor, c.created_at::text
    from attendance_corrections c join employees e on e.id = c.employee_id left join users u on u.id = c.actor_id
    where c.school_id = ${user.schoolId} ${emp ? sql`and c.employee_id = ${emp}` : sql``}
      ${range === "week" ? sql`and c.on_date >= current_date - 7` : range === "month" ? sql`and c.on_date >= date_trunc('month', current_date)` : sql``}
    order by c.created_at desc limit 100`;
  return (
    <>
      <PageHeader title="Manual attendance correction history" subtitle="Original and corrected values with the reason and who made the change. Records are never deleted." />
      <StaffAttendanceTabs current="corrections" />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Please check the form."}</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>Correction saved and added to the history.</Notice></div>}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card className="p-6">
          <CardHeader title={`${rows.length} correction${rows.length === 1 ? "" : "s"}`} />
          <form action="/hr/attendance/corrections" className="mt-4 flex flex-wrap items-end gap-3">
            <FormField label="Staff member" name="employee" className="min-w-[200px]"><Select id="employee" name="employee" defaultValue={String(emp)}><option value="0">All staff</option>{employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></FormField>
            <FormField label="Date range" name="range"><Select id="range" name="range" defaultValue={range}><option value="week">Last 7 days</option><option value="month">This month</option><option value="all">All time</option></Select></FormField>
            <button className="h-[44px] rounded-12 border border-line px-4 text-[12px] font-bold text-ink hover:bg-canvas">Apply</button>
          </form>
          <div className="mt-4"><DataTable rows={rows} rowKey={(r) => r.id} empty="No corrections in this range." columns={[
            { key: "n", header: "Staff member", cell: (r) => <span><span className="font-bold">{r.name}</span><br /><span className="text-[11px] text-muted">{date(r.on_date)}</span></span> },
            { key: "f", header: "Field", cell: (r) => <Badge tone="blue">{FIELD[r.field]}</Badge> },
            { key: "c", header: "Change", cell: (r) => <span className="font-bold">{r.old_value || "—"} → {r.new_value}</span> },
            { key: "r", header: "Reason", cell: (r) => r.reason },
            { key: "a", header: "Corrected by", cell: (r) => <span>{r.actor ?? "—"}<br /><span className="text-[11px] text-muted">{dateTime(r.created_at)}</span></span> },
          ]} /></div>
        </Card>
        <Card className="h-fit p-6" id="new">
          <CardHeader title="Record a correction" subtitle="Updates the attendance record and keeps the original value" />
          <form action={correctStaffAttendance} className="mt-4 space-y-3">
            <FormField label="Staff member" name="employee_id"><Select id="employee_id" name="employee_id" required defaultValue=""><option value="" disabled>Select employee</option>{employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></FormField>
            <FormField label="Date" name="on_date"><Input id="on_date" name="on_date" type="date" max={todayISO()} required defaultValue={todayISO()} /></FormField>
            <FormField label="Field" name="field"><Select id="field" name="field" defaultValue="check_in">{Object.entries(FIELD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></FormField>
            <FormField label="Corrected value" name="new_value" hint="(08:05 for times; present, late, absent or leave for status)"><Input id="new_value" name="new_value" required /></FormField>
            <FormField label="Reason" name="reason"><Textarea id="reason" name="reason" rows={3} required /></FormField>
            <SubmitButton>Review correction</SubmitButton>
          </form>
        </Card>
      </div>
    </>
  );
}
