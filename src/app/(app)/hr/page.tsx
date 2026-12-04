import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ActionList } from "@/components/ui/list";
import { Ring } from "@/components/ui/ring";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { requireSchoolUser } from "@/lib/auth";
import { date, greeting, num, pct, pkr, todayISO } from "@/lib/format";
import { getHrStats, getStaffRegister, listLeave, listRuns } from "@/lib/queries/hr";

export const metadata: Metadata = { title: "HR dashboard · School Pay" };

export default async function HrDashboard() {
  const user = await requireSchoolUser(["hr_officer", "school_admin"]);
  const [k, leave, runs, register] = await Promise.all([getHrStats(user.schoolId), listLeave(user.schoolId, "pending"), listRuns(user.schoolId), getStaffRegister(user.schoolId, todayISO())]);
  const away = register.filter((r) => r.status === "absent" || r.status === "leave");
  const run = runs[0];
  return (
    <>
      <PageHeader title={`${greeting()}, ${user.name.split(" ")[0]}`} subtitle="Staff, leave and payroll at a glance" actions={<ButtonLink href="/hr/employees/new" size="sm">Add employee</ButtonLink>} />
      <StatGrid>
        <StatCard label="Employees" value={num(k.employees)} note={`${k.teaching} teaching staff`} />
        <StatCard label="Present today" value={num(k.present)} note={`${pct(k.present, k.employees)} attendance`} tone="blue" live />
        <StatCard label="Leave requests" value={num(k.pending_leave)} note="Waiting for a decision" tone={k.pending_leave ? "amber" : "brand"} />
        <StatCard label={`Payroll · ${run?.period ?? "—"}`} value={pkr(run?.net ?? 0, { compact: true })} note={run ? `Status: ${run.status}` : "No run"} tone="coral" />
      </StatGrid>
      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card className="p-5">
          <CardHeader title="Attendance today" action={<Link href="/hr/attendance" className="text-[11px] font-bold text-brand">Register →</Link>} />
          <div className="mt-4 flex items-center gap-4"><Ring value={k.employees ? (k.present / k.employees) * 100 : 0} size={96}><span className="text-[16px] font-bold">{pct(k.present, k.employees, 0)}</span></Ring><p className="text-[12px] text-muted">{k.present} in · {away.length} away · {k.employees - k.marked} not marked</p></div>
          <ul className="mt-4">{away.slice(0, 6).map((a) => <li key={a.id} className="flex justify-between border-b border-line py-2 text-[12px] last:border-0"><span className="font-bold text-ink">{a.name}</span><Badge tone={a.status === "leave" ? "blue" : "coral"}>{a.status}</Badge></li>)}</ul>
        </Card>
        <Card className="p-5">
          <CardHeader title="Leave approvals" action={<Link href="/hr/leave" className="text-[11px] font-bold text-brand">All →</Link>} />
          <ul className="mt-3">
            {leave.length === 0 && <li className="py-4 text-[12px] text-muted">Nothing waiting.</li>}
            {leave.slice(0, 6).map((l) => <li key={l.id} className="border-b border-line py-3 text-[12px] last:border-0"><b className="text-ink">{l.name}</b> · <span className="capitalize">{l.kind}</span><br /><span className="text-muted">{date(l.from_date)} – {date(l.to_date)} · {l.reason}</span></li>)}
          </ul>
        </Card>
        <Card className="p-5">
          <CardHeader title="Quick actions" />
          <ActionList items={[
            { label: "Employee records", href: "/hr/employees" },
            { label: "Leave & payroll", href: "/hr/leave" },
            { label: "Staff attendance", href: "/hr/attendance" },
            { label: "Offer & appointment letters", href: "/hr/letters" },
            { label: "Export employees (CSV)", href: "/hr/employees/export" },
          ]} />
        </Card>
      </div>
    </>
  );
}
