import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { PrintButton } from "@/components/ui/print-button";
import { requireUser } from "@/lib/auth";
import { date, num, pkr } from "@/lib/format";
import { getSetting } from "@/lib/settings";
import { getPayslip } from "@/lib/queries/hr";

export const metadata: Metadata = { title: "Payslip · School Pay" };

export default async function PayslipPage({ params }: PageProps<"/payslips/[id]">) {
  const user = await requireUser();
  const s = await getPayslip(Number((await params).id));
  if (!s || s.school_id !== user.schoolId) notFound();
  if (!["school_admin", "hr_officer", "accountant"].includes(user.role) && s.user_id !== user.id) notFound();
  const gross = s.basic + s.allowances;
  const other = s.deductions - s.tax - s.absence_deduction;
  const { deductionLabel } = await getSetting(s.school_id, "payroll");
  const deductions: [string, number][] = [[deductionLabel, s.tax], [s.absences ? `Absence (${s.absences} day${s.absences === 1 ? "" : "s"})` : "Absence", s.absence_deduction], ...(other > 0 ? [["Other", other] as [string, number]] : [])];
  return (
    <>
      <div className="no-print"><PageHeader title={`Payslip · ${s.period}`} subtitle={`${s.name} · ${s.employee_no}`} actions={<PrintButton>Print / save PDF</PrintButton>} /></div>
      <article className="mx-auto max-w-[720px] rounded-16 border border-line bg-paper p-8 shadow-card print:shadow-none">
        <header className="flex items-start justify-between border-b border-line pb-4">
          <div><p className="text-[20px] font-bold text-brand">{s.school}</p><p className="text-[12px] text-muted">Salary slip for {s.period}</p></div>
          <Badge tone={s.status === "paid" ? "mint" : s.status === "held" ? "coral" : "amber"}>{s.status === "pending" ? (s.run_status === "draft" ? "Draft" : "Approved") : s.status}</Badge>
        </header>
        <dl className="mt-5 grid grid-cols-2 gap-3 text-[12px] sm:grid-cols-4">
          {[["Employee", s.name], ["Employee no.", s.employee_no], ["Designation", s.designation], ["Department", s.department], ["CNIC", s.cnic || "—"], ["Joined", date(s.joined_on)], ["Paid on", s.paid_on ? date(s.paid_on) : "—"], ["Method", "Bank transfer"]].map(([k, v]) => (
            <div key={k}><dt className="text-[10px] font-bold text-muted uppercase">{k}</dt><dd className="font-bold text-ink">{v}</dd></div>
          ))}
        </dl>
        <div className="mt-6 grid gap-6 sm:grid-cols-2">
          <table className="w-full text-[12px]"><thead><tr className="border-b border-line text-left text-[10px] text-muted uppercase"><th className="py-2">Earnings</th><th className="text-right">PKR</th></tr></thead>
            <tbody><tr><td className="py-2">Basic salary</td><td className="text-right">{num(s.basic)}</td></tr><tr><td className="py-2">Allowances</td><td className="text-right">{num(s.allowances)}</td></tr><tr className="border-t border-line font-bold"><td className="py-2">Gross</td><td className="text-right">{num(gross)}</td></tr></tbody></table>
          <table className="w-full text-[12px]"><thead><tr className="border-b border-line text-left text-[10px] text-muted uppercase"><th className="py-2">Deductions</th><th className="text-right">PKR</th></tr></thead>
            <tbody>{deductions.map(([label, amount]) => <tr key={label}><td className="py-2">{label}</td><td className="text-right">{num(amount)}</td></tr>)}<tr className="border-t border-line font-bold"><td className="py-2">Total</td><td className="text-right">{num(s.deductions)}</td></tr></tbody></table>
        </div>
        <div className="mt-6 flex items-center justify-between rounded-12 bg-mint px-5 py-4"><span className="text-[12px] font-bold text-brand uppercase">Net pay</span><span className="text-[24px] font-bold text-brand">{pkr(s.net)}</span></div>
        <p className="mt-6 text-[10px] text-muted">This is a computer-generated payslip and does not need a signature.</p>
      </article>
    </>
  );
}
