import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/badge";
import { PrintButton } from "@/components/ui/print-button";
import { canViewStudentFees } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { feesPath, schoolPaymentText } from "@/lib/checkout";
import { sql } from "@/lib/db";
import { payableInvoice } from "@/lib/fees-core";
import { date, pkrExact as pkr } from "@/lib/format";
import { getSetting } from "@/lib/settings";

export const metadata: Metadata = { title: "Fee challan · School Pay" };

export default async function InvoicePage({ params }: PageProps<"/invoices/[no]">) {
  const user = await requireUser();
  const no = (await params).no;
  const [inv] = await sql<{ id: number; school_id: number; invoice_no: string; period: string; issued_on: Date; due_on: Date; amount: number; discount: number; fine: number; paid: number; status: string; kind: string; student_id: number; student_name: string; admission_no: string; class_label: string; guardian_name: string | null; school_name: string; school_address: string }[]>`
    select i.*, s.full_name as student_name, s.admission_no, coalesce(c.name || se.name, '—') as class_label, g.name as guardian_name, sc.name as school_name, sc.address as school_address
    from invoices i join students s on s.id = i.student_id left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id
    left join guardians g on g.id = s.guardian_id join schools sc on sc.id = i.school_id where i.invoice_no = ${no}`;
  if (!inv || !(await canViewStudentFees(user, inv.student_id))) notFound();
  const [fees, [opening], lines, pay] = await Promise.all([getSetting(inv.school_id, "fees"), user.role === "parent" || user.role === "student" ? [] : sql<{ file_name: string; source_ref: string; cutover_on: string; batch_id: number; approver: string | null }[]>`select b.file_name, o.source_ref, o.cutover_on::text, o.batch_id, u.name as approver from opening_balances o join import_batches b on b.id = o.batch_id left join users u on u.id = o.approved_by where o.invoice_id = ${inv.id}`, sql<{ description: string; amount: number }[]>`select description, amount from invoice_lines where invoice_id = ${inv.id} order by id`, schoolPaymentText(inv.school_id)]);
  const total = inv.amount - inv.discount + inv.fine;
  const balance = total - inv.paid;
  return (
    <div className="mx-auto max-w-[720px]">
      <Card className="p-8">
        <div className="flex items-start justify-between border-b border-line pb-5">
          <div>
            <p className="text-[20px] font-bold text-ink">{inv.school_name}</p>
            <p className="text-[11px] text-muted">{inv.school_address}</p>
          </div>
          <div className="text-right">
            <p className="text-[10px] font-bold text-muted">FEE CHALLAN</p>
            <p className="text-[18px] font-bold text-brand">{inv.invoice_no}</p>
            <StatusBadge status={inv.status} />
          </div>
        </div>
        <dl className="mt-5 grid gap-3 text-[12px] sm:grid-cols-3">
          <div><dt className="text-muted">Student</dt><dd className="font-bold">{inv.student_name}</dd><dd className="text-muted">{inv.class_label} · {inv.admission_no}</dd></div>
          <div><dt className="text-muted">Period</dt><dd className="font-bold">{inv.period}</dd><dd className="text-muted">Issued {date(inv.issued_on)}</dd></div>
          <div><dt className="text-muted">Due date</dt><dd className="font-bold">{date(inv.due_on)}</dd>{inv.kind === "fees" && fees.lateFee > 0 && <dd className="text-muted">{pkr(fees.lateFee)} late fee if unpaid {fees.lateFeeGraceDays ? `${fees.lateFeeGraceDays} days ` : ""}after the due date</dd>}</div>
        </dl>
        {inv.kind === "opening" && <p className="mt-4 rounded-12 bg-canvas px-4 py-3 text-[12px] text-ink">Balance owed before the school moved to SchoolPay on {date(inv.issued_on)}. It was not billed in SchoolPay.
          {opening && <span className="no-print block text-muted">From {opening.file_name}, {opening.source_ref}. Approved by {opening.approver ?? "a former user"}. {(user.role === "school_admin" || user.role === "accountant") && <Link href={`/move-from-excel/${opening.batch_id}`} className="font-bold text-brand">Open the import</Link>}</span>}</p>}
        <table className="mt-6 w-full text-[12px]">
          <tbody>
            {lines.map((l, i) => <tr key={i} className="border-b border-line"><td className="py-2">{l.description}</td><td className="text-right">{pkr(l.amount)}</td></tr>)}
            {inv.discount > 0 && <tr className="border-b border-line"><td className="py-2">Concession</td><td className="text-right">− {pkr(inv.discount)}</td></tr>}
            {inv.fine > 0 && <tr className="border-b border-line"><td className="py-2">Late fine</td><td className="text-right">{pkr(inv.fine)}</td></tr>}
            <tr className="font-bold"><td className="py-2">Total</td><td className="text-right">{pkr(total)}</td></tr>
            <tr><td className="py-1 text-muted">Paid</td><td className="text-right text-muted">{pkr(inv.paid)}</td></tr>
            <tr className="text-[15px] font-bold text-brand"><td className="py-2">Balance due</td><td className="text-right">{pkr(balance)}</td></tr>
          </tbody>
        </table>
        <p className="mt-6 text-[10px] text-muted">{[...pay.transfers.map((t) => `Transfer to ${t}.`), pay.text || "Pay at the school cash counter."].join(" ")} Quote the invoice number.</p>
      </Card>
      <div className="no-print mt-4 flex gap-2">
        <PrintButton>Print challan</PrintButton>
        {(user.role === "parent" || user.role === "student") && payableInvoice({ status: inv.status, balance }) && <ButtonLink href={`${feesPath(user)}/pay/${inv.invoice_no}`}>Pay online</ButtonLink>}
      </div>
    </div>
  );
}
