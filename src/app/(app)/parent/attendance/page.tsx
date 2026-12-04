import type { Metadata } from "next";
import { ChildSwitcher, FamilyPage, SimpleTable } from "@/components/features/family-page";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Bars } from "@/components/ui/bars";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { requestLeave } from "@/lib/actions/family";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dayMonth, todayISO } from "@/lib/format";
import { attendanceSummary, attendanceTrend, resolveChild } from "@/lib/queries/family";

export const metadata: Metadata = { title: "Attendance detail · School Pay" };

const LEAVE_ALLOWANCE = 10;
const ERRORS: Record<string, string> = {
  from_date: "Choose the first day of leave.", to_date: "Choose the last day of leave.", reason: "Give a reason of at least 5 characters.",
  range: "The last day must be on or after the first day.", past: "Leave can be requested up to 7 days back. For older absences, message the class teacher.",
};
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export default async function ParentAttendance({ searchParams }: PageProps<"/parent/attendance">) {
  const user = await requireSchoolUser(["parent"]);
  const sp = await searchParams;
  const { children, child } = await resolveChild(user, sp.child);
  const today = todayISO();
  const [sum, trend, history, leaves] = await Promise.all([
    attendanceSummary(child.id),
    attendanceTrend(child.id, 4),
    sql<{ d: string; status: string | null; marked_at: string | null; source: string | null; note: string | null }[]>`
      select d::date::text as d, a.status, to_char(a.marked_at, 'HH24:MI') as marked_at, a.source, a.note
      from generate_series(current_date - 13, current_date, interval '1 day') d left join attendance a on a.student_id = ${child.id} and a.on_date = d::date order by d desc`,
    sql<{ id: number; from_date: string; to_date: string; reason: string; status: string; days: number }[]>`
      select id, from_date::text, to_date::text, reason, status, (to_date - from_date + 1)::int as days from student_leave where student_id = ${child.id} order by created_at desc limit 6`,
  ]);
  const used = leaves.filter((l) => l.status === "approved" && l.from_date.startsWith(today.slice(0, 4))).reduce((a, l) => a + l.days, 0);
  const lateDelta = sum.late_cur - sum.late_prev;
  const err = typeof sp.error === "string" ? ERRORS[sp.error] : undefined;

  return (
    <>
      <PageHeader title="Attendance detail" subtitle={`Daily presence, punctuality and leave history · ${child.full_name}, ${child.class_label}`} />
      <ChildSwitcher kids={children} current={child.id} base="/parent/attendance" />
      <FamilyPage
        stats={[
          { label: "Present", value: `${sum.present + sum.late} days`, note: sum.rate == null ? "No register yet" : `${sum.rate.toFixed(1)}% term rate` },
          { label: "Absent", value: `${sum.absent} days`, note: `${sum.leave} on approved leave`, tone: sum.absent > 5 ? "coral" : "brand" },
          { label: "Late", value: `${sum.late} times`, note: `${lateDelta > 0 ? "+" : lateDelta < 0 ? "−" : "±"}${Math.abs(lateDelta)} vs last month`, tone: lateDelta > 0 ? "amber" : "brand" },
          { label: "Leave balance", value: `${Math.max(0, LEAVE_ALLOWANCE - used)} days`, note: `Annual allowance ${LEAVE_ALLOWANCE}`, tone: "blue" },
        ]}
        title="Attendance history"
        subtitle="Last 14 days · verified school records"
        table={<SimpleTable head={["Date", "Day", "Check-in", "Status"]} rows={history.map((h) => {
          const dow = new Date(h.d + "T12:00:00").getDay();
          return [dayMonth(h.d + "T12:00:00"), DAYS[dow], h.status && h.status !== "absent" && h.status !== "leave" ? (h.marked_at ?? "—") : "—",
            h.status ? <StatusBadge key="s" status={h.status} /> : dow === 0 ? <Badge key="s" tone="gray">Weekend</Badge> : h.d === today ? <Badge key="s" tone="gray">Not marked yet</Badge> : <Badge key="s" tone="gray">No school</Badge>];
        })} />}
        updatesTitle="Monthly trend"
        updates={trend.map((t) => `${t.label} ${t.pct == null ? "—" : `${Math.round(t.pct)}%`}`)}
        quick={[
          { label: "Submit leave", note: "Tell the class teacher", href: "#leave" },
          { label: "Message teacher", note: "Open inbox", href: "/inbox" },
          { label: "Pay fees", note: "Secure checkout", href: `/parent/fees?child=${child.id}` },
          { label: "Results", note: "Latest report card", href: `/parent/results?child=${child.id}` },
        ]}
      >
        <Card className="p-6">
          <CardHeader title="Attendance trend" subtitle="Present or late, by month" />
          <div className="mt-4"><Bars data={trend.map((t) => ({ label: t.label, value: t.pct ?? 0 }))} format={(v) => `${Math.round(v)}%`} /></div>
        </Card>
        <Card className="p-6" id="leave">
          <CardHeader title="Request leave" subtitle="The class teacher approves leave and the register is updated automatically" />
          <div className="mt-4 space-y-3">
            {sp.requested && <Notice>Leave request sent to the class teacher.</Notice>}
            {err && <Notice tone="coral">{err}</Notice>}
          </div>
          <form action={requestLeave.bind(null, child.id)} className="mt-4 grid gap-4 md:grid-cols-2">
            <FormField label="First day" name="from_date"><Input id="from_date" name="from_date" type="date" required defaultValue={today} /></FormField>
            <FormField label="Last day" name="to_date"><Input id="to_date" name="to_date" type="date" required defaultValue={today} /></FormField>
            <FormField label="Reason" name="reason" className="md:col-span-2"><Textarea id="reason" name="reason" rows={3} required minLength={5} maxLength={300} placeholder="e.g. Family wedding in Lahore" /></FormField>
            <div className="md:col-span-2 flex justify-end"><SubmitButton pendingText="Sending…">Send request</SubmitButton></div>
          </form>
          <div className="mt-6">
            <SimpleTable head={["Dates", "Days", "Reason", "Status"]} empty="No leave requested yet." rows={leaves.map((l) => [
              l.from_date === l.to_date ? dayMonth(l.from_date + "T12:00:00") : `${dayMonth(l.from_date + "T12:00:00")} – ${dayMonth(l.to_date + "T12:00:00")}`, l.days, l.reason, <StatusBadge key="s" status={l.status} />,
            ])} />
          </div>
        </Card>
      </FamilyPage>
    </>
  );
}
