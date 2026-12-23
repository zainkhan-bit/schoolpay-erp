import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { ActionList } from "@/components/ui/list";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { Tabs } from "@/components/ui/tabs";
import { decideLeave, generateRun, recalculateRun } from "@/lib/actions/hr";
import { requireSchoolUser } from "@/lib/auth";
import { date, num, pkr } from "@/lib/format";
import { getRunSlips, listLeave, listRuns } from "@/lib/queries/hr";

export const metadata: Metadata = { title: "Leave & payroll · School Pay" };

export default async function LeavePayrollPage({ searchParams }: PageProps<"/hr/leave">) {
  const user = await requireSchoolUser(["hr_officer", "school_admin"]);
  const sp = await searchParams;
  const status = typeof sp.status === "string" ? sp.status : "pending";
  const [runs, leave] = await Promise.all([listRuns(user.schoolId), listLeave(user.schoolId, status === "all" ? undefined : status)]);
  const run = runs[0];
  const slips = run ? await getRunSlips(run.id) : [];
  const checks = slips.filter((s) => s.status === "held" || s.absences > 0 || s.on_leave);
  const here = `/hr/leave?status=${status}`;

  return (
    <>
      <PageHeader title="Leave & payroll" subtitle={run ? `${run.period} payroll · ${run.status}` : "No payroll run yet"} actions={<ButtonLink href={user.role === "school_admin" ? "/admin/payroll" : `/payslips/${slips[0]?.id ?? ""}`} variant="secondary" size="sm">{user.role === "school_admin" ? "Open payroll run" : "Sample payslip"}</ButtonLink>} />
      {sp.decided && <div className="mb-4"><Notice>Leave request {String(sp.decided)}. The employee has been notified.</Notice></div>}
      {sp.generated && <div className="mb-4"><Notice>Payroll draft created for principal approval.</Notice></div>}
      {sp.recalculated && <div className="mb-4"><Notice>Draft worked out again from attendance and salaries.</Notice></div>}
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{sp.error === "future" ? "Payroll is up to date. The next month opens on its first day." : "That payroll could not be prepared."}</Notice></div>}

      <StatGrid>
        <StatCard label="Gross payroll" value={pkr(run?.gross ?? 0, { compact: true })} note={run?.period} />
        <StatCard label="Deductions" value={pkr(run?.deductions ?? 0, { compact: true })} note="Tax, loans & absence" tone="amber" />
        <StatCard label="Net payable" value={pkr(run?.net ?? 0, { compact: true })} note={`${run?.employees ?? 0} employees`} tone="blue" />
        <StatCard label="Pending checks" value={num(checks.length)} note="Before finalization" tone={checks.length ? "coral" : "brand"} />
      </StatGrid>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="p-5">
          <CardHeader title="Payroll validation" subtitle="Slips that need a look: absences, long leave or held" />
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-[12px]">
              <thead><tr className="bg-canvas text-[10px] font-bold text-muted uppercase"><th className="rounded-l-12 px-4 py-[10px]">Employee</th><th className="text-right">Gross</th><th className="text-right">Deduction</th><th className="text-right">Net</th><th className="rounded-r-12 px-4 text-right">Check</th></tr></thead>
              <tbody>
                {(checks.length ? checks : slips.slice(0, 10)).map((s) => (
                  <tr key={s.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-3"><Link href={`/payslips/${s.id}`} className="font-bold text-ink hover:text-brand">{s.name}</Link><br /><span className="text-muted">{s.designation}</span></td>
                    <td className="text-right">{num(s.basic + s.allowances)}</td>
                    <td className="text-right">{num(s.deductions)}</td>
                    <td className="text-right font-bold">{num(s.net)}</td>
                    <td className="px-4 text-right">{s.status === "held" ? <Badge tone="coral">Held</Badge> : s.on_leave ? <Badge tone="blue">On leave</Badge> : s.absences ? <Badge tone="amber">{s.absences} absent</Badge> : <Badge>OK</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="space-y-6">
          <Card className="p-5">
            <CardHeader title="Leave approvals" subtitle="Approved leave is written to the staff register" />
            <div className="mt-3"><Tabs current={status} items={["pending", "approved", "rejected", "all"].map((s) => ({ label: s[0].toUpperCase() + s.slice(1), value: s, href: `/hr/leave?status=${s}` }))} /></div>
            <ul className="mt-3">
              {leave.length === 0 && <li className="py-6 text-center text-[12px] text-muted">No {status === "all" ? "" : status} requests.</li>}
              {leave.map((l) => (
                <li key={l.id} className="border-b border-line py-3 text-[12px] last:border-0">
                  <p><Link href={`/hr/employees/${l.employee_id}`} className="font-bold text-ink hover:text-brand">{l.name}</Link> · <span className="capitalize">{l.kind}</span> · {date(l.from_date)}{l.days > 1 ? ` – ${date(l.to_date)}` : ""} ({l.days}d)</p>
                  <p className="text-muted">{l.reason}</p>
                  {l.status === "pending" ? (
                    <div className="mt-2 flex gap-2">
                      <form action={decideLeave.bind(null, l.id, "approved")}><input type="hidden" name="back" value={here} /><button className="h-8 rounded-8 bg-brand px-3 text-[11px] font-bold text-paper">Approve</button></form>
                      <form action={decideLeave.bind(null, l.id, "rejected")}><input type="hidden" name="back" value={here} /><button className="h-8 rounded-8 border border-line px-3 text-[11px] font-bold">Reject</button></form>
                    </div>
                  ) : <p className="mt-1"><Badge tone={l.status === "approved" ? "mint" : "gray"}>{l.status}</Badge> <span className="text-muted">by {l.decided_by ?? "—"}</span></p>}
                </li>
              ))}
            </ul>
          </Card>
          <Card className="p-5">
            <CardHeader title="Activity & controls" />
            <ActionList items={[{ label: "Add record", href: "/hr/employees/new" }, { label: "Staff attendance", href: "/hr/attendance" }, { label: "Export employees (CSV)", href: "/hr/employees/export" }]} />
            <form action={generateRun} className="mt-3"><input type="hidden" name="back" value="/hr/leave" /><button className="h-[42px] w-full rounded-12 border border-line text-[12px] font-bold hover:bg-canvas">Prepare next payroll draft</button></form>
            {run?.status === "draft" && <form action={recalculateRun.bind(null, run.id)} className="mt-2"><input type="hidden" name="back" value="/hr/leave" /><button className="h-[42px] w-full rounded-12 border border-line text-[12px] font-bold hover:bg-canvas">Recalculate {run.period} draft</button></form>}
          </Card>
        </div>
      </div>
    </>
  );
}
