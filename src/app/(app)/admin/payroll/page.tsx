import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input, Notice } from "@/components/ui/form";
import { ActionList, RecordList, RecordRow } from "@/components/ui/list";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { approveRun, generateRun, payRun, paySlip, recalculateRun, savePayrollRules, setSlipStatus } from "@/lib/actions/hr";
import { requireSchoolUser } from "@/lib/auth";
import { date, num, pct, pkr } from "@/lib/format";
import { payrollMonths } from "@/lib/payroll";
import { getHrStats, getRunSlips, listRuns } from "@/lib/queries/hr";
import { getSetting } from "@/lib/settings";

export const metadata: Metadata = { title: "Staff & payroll · School Pay" };
const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export default async function PayrollPage({ searchParams }: PageProps<"/admin/payroll">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const [k, runs, months, rules] = await Promise.all([getHrStats(user.schoolId), listRuns(user.schoolId), payrollMonths(user.schoolId), getSetting(user.schoolId, "payroll")]);
  const run = runs.find((r) => r.id === Number(str(sp.run))) ?? runs[0];
  const q = str(sp.q);
  const slips = run ? await getRunSlips(run.id, q) : [];
  const here = `/admin/payroll?run=${run?.id ?? ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  const pendingApprovals = k.pending_leave + (run?.status === "draft" ? 1 : 0);
  const notices: Record<string, string> = { approved: "Payroll run approved. Record disbursement after sending it through the bank.", paid: "Payroll disbursement recorded. Payslips are available to staff.", generated: "New payroll run created as a draft.", recalculated: "Draft worked out again from attendance, salaries and the payroll rules.", slip_paid: "Payslip paid and posted to the cash book.", rules: "Payroll rules saved. Recalculate a draft to apply them." };
  const errors: Record<string, string> = { exists: "A run for that month already exists.", future: "Payroll can be prepared up to the current month.", draft: "Only a draft can be recalculated.", slip: "This payslip can’t be paid now.", rules: "Enter a percentage from 0 to 50 and a name for the deduction." };
  const msg = Object.keys(notices).find((n) => sp[n]);

  return (
    <>
      <PageHeader
        title="Staff & payroll"
        subtitle="Employees, staff attendance and monthly salary runs"
        actions={
          <>
            <ButtonLink href="/hr/employees" variant="secondary" size="sm">Employees</ButtonLink>
            <ButtonLink href="/hr/leave" variant="secondary" size="sm">Leave requests</ButtonLink>
            <ButtonLink href="/hr/attendance" variant="secondary" size="sm">Staff attendance</ButtonLink>
          </>
        }
      />
      {msg && <div className="mb-4"><Notice>{notices[msg]}</Notice></div>}
      {sp.error && <div className="mb-4"><Notice tone="coral">{errors[String(sp.error)] ?? "The run must be approved by the principal first."}</Notice></div>}

      <StatGrid>
        <StatCard label="Employees" value={num(k.employees)} note={`${k.teaching} teaching staff`} />
        <StatCard label="Present today" value={num(k.present)} note={`${pct(k.present, k.employees)} attendance`} tone="blue" live />
        <StatCard label="Payroll total" value={pkr(run?.net ?? 0, { compact: true })} note={run?.period ?? "No run yet"} tone="amber" />
        <StatCard label="Pending approvals" value={pendingApprovals} note={run?.status === "draft" ? "Principal action" : `${k.pending_leave} leave requests`} tone={pendingApprovals ? "coral" : "brand"} />
      </StatGrid>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="p-5">
          <CardHeader
            title="Payroll run"
            subtitle={run ? `${run.period} salary review and payment status` : "No payroll runs yet"}
            action={<form action="/admin/payroll" className="flex gap-2"><input type="hidden" name="run" value={run?.id} /><Input name="q" defaultValue={q} placeholder="Search staff" aria-label="Search staff" className="h-8 w-40 text-[11px]" /></form>}
          />
          <RecordList empty="No employees match.">
            {slips.map((s) => {
              const status = s.status === "paid" ? <Badge>Paid</Badge> : s.status === "held" ? <Badge tone="coral">Held</Badge> : s.on_leave ? <Badge tone="amber">Leave due</Badge> : <Badge tone="blue">Ready</Badge>;
              return (
                <RecordRow
                  key={s.id}
                  item={<Link href={`/hr/employees/${s.employee_id}`} className="hover:underline">{s.name}</Link>}
                  detail={`${s.designation} · Gross ${pkr(s.basic + s.allowances, { compact: true })} · Net ${pkr(s.net, { compact: true })}${s.absences ? ` · ${s.absences} absent` : ""}`}
                  status={status}
                  action={
                    s.status === "paid" ? <Link className="text-[11px] font-bold text-brand hover:underline" href={`/payslips/${s.id}`}>Slip →</Link> : (
                      <form action={setSlipStatus.bind(null, s.id, s.status === "held" ? "pending" : "held")} className="flex justify-end gap-2">
                        <input type="hidden" name="back" value={here} />
                        <Link className="text-[11px] font-bold text-brand hover:underline" href={`/payslips/${s.id}`}>Review</Link>
                        <button className="text-[11px] font-bold text-[#a23b22] hover:underline">{s.status === "held" ? "Release" : "Hold"}</button>
                        {run?.status === "paid" && s.status === "pending" && <button formAction={paySlip.bind(null, s.id)} className="text-[11px] font-bold text-brand hover:underline">Pay</button>}
                      </form>
                    )
                  }
                />
              );
            })}
          </RecordList>
        </Card>

        <div className="space-y-6">
          {run && (
            <Card className="p-5">
              <CardHeader title="Payroll summary" subtitle={run.period} action={<Badge tone={run.status === "paid" ? "mint" : run.status === "approved" ? "blue" : "amber"}>{run.status}</Badge>} />
              <p className="mt-4 text-[28px] font-bold text-ink">{pkr(run.net, { compact: true })}</p>
              <ul className="mt-2 space-y-1 text-[12px] text-muted">
                <li>{run.employees} employees · gross {pkr(run.gross, { compact: true })}</li>
                <li>Deductions {pkr(run.deductions, { compact: true })}</li>
                <li>{pkr(run.approved_net, { compact: true })} {run.status === "draft" ? "ready for approval" : "approved"}</li>
                {run.held > 0 && <li className="text-[#a23b22]">{run.held} slips held</li>}
                {run.paid_on && <li>Paid {date(run.paid_on)}</li>}
              </ul>
              {run.status === "draft" && (
                <form action={approveRun.bind(null, run.id)} className="mt-4"><input type="hidden" name="back" value={here} /><SubmitButton className="w-full" pendingText="Approving…">Approve payroll</SubmitButton></form>
              )}
              {run.status === "draft" && (
                <form action={recalculateRun.bind(null, run.id)} className="mt-2"><input type="hidden" name="back" value={here} /><Button variant="secondary" className="w-full">Recalculate draft</Button></form>
              )}
              {run.status === "approved" && (
                <form action={payRun.bind(null, run.id)} className="mt-4"><input type="hidden" name="back" value={here} /><SubmitButton className="w-full" pendingText="Recording…">Record bank disbursement · {pkr(run.approved_net, { compact: true })}</SubmitButton></form>
              )}
            </Card>
          )}
          <Card className="p-5">
            <CardHeader title="Staff operations" />
            <ActionList items={[
              { label: "Add employee", href: "/hr/employees/new" },
              { label: "Review leave requests", href: "/hr/leave" },
              { label: "Mark staff attendance", href: "/hr/attendance" },
              { label: "Open payroll history", href: "#history" },
            ]} />
            <form action={generateRun} className="mt-3"><input type="hidden" name="back" value="/admin/payroll" />
              <label className="block text-[11px] font-bold text-muted">Payroll month<Input name="month" type="month" required max={months.current} defaultValue={months.next ?? months.current} className="mt-1" /></label>
              <Button variant="secondary" className="mt-2 w-full">Generate payslips</Button>
              <p className="mt-2 text-[11px] text-muted">{months.next ? "Absences come from that month’s staff register." : "Payroll is up to date. The next month opens on its first day."}</p>
            </form>
          </Card>
          <Card className="p-5">
            <CardHeader title="Payroll rules" subtitle="Used when a draft is made or recalculated" />
            <form action={savePayrollRules} className="mt-3 space-y-3">
              <label className="block text-[11px] font-bold text-muted">Deduction name<Input name="label" defaultValue={rules.deductionLabel} required className="mt-1" /></label>
              <label className="block text-[11px] font-bold text-muted">Percent of basic salary<Input name="percent" type="number" min={0} max={50} step="0.01" defaultValue={rules.deductionPercent} required className="mt-1" /></label>
              <label className="flex items-center gap-2 text-[12px] text-ink"><input type="checkbox" name="absence" defaultChecked={rules.absenceDeduction} /> Deduct absent days (basic ÷ 30 a day)</label>
              <Button variant="secondary" size="sm">Save rules</Button>
            </form>
          </Card>
          <Card className="p-5" id="history">
            <CardHeader title="Payroll history" />
            <ul className="mt-3">
              {runs.map((r) => (
                <li key={r.id} className="flex items-center justify-between border-b border-line py-3 text-[12px] last:border-0">
                  <Link href={`/admin/payroll?run=${r.id}`} className={`font-bold ${r.id === run?.id ? "text-brand" : "text-ink"} hover:underline`}>{r.period}</Link>
                  <span className="text-muted">{pkr(r.net, { compact: true })} · {r.status}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
