import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ButtonLink } from "@/components/ui/button";
import { Input, Label, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { Card } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/badge";
import { PrintButton } from "@/components/ui/print-button";
import { canViewStudentFees } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { feesPath, schoolPaymentText } from "@/lib/checkout";
import { sql } from "@/lib/db";
import { payableInvoice } from "@/lib/fees-core";
import { date, pkrExact as pkr } from "@/lib/format";
import { adjustInvoice } from "@/lib/actions/month-close";
import { can } from "@/lib/permissions";
import { getSetting } from "@/lib/settings";

export const metadata: Metadata = { title: "Fee challan · School Pay" };

const CORRECT_ERR: Record<string, string> = { amount: "Enter an amount above zero.", reason: "Give a reason of at least 5 characters.", balance: "The discount can’t be more than what is still owed. Refund a payment instead.", fine: "There is no late fee of that amount left to cancel.", paid: "Something was paid on this invoice, or nothing is owed, so it can’t be cancelled. Refund the payment first, or give a discount.", status: "This invoice is cancelled.", effective_on: "Choose a day between the invoice date and today.", closed_month: "That month is closed. Date the correction today.", kind: "Choose what to correct." };
const CORRECTION: Record<string, string> = { discount: "Discount", late_fee: "Late fee cancelled", charge: "Extra charge", cancel: "Invoice cancelled" };

export default async function InvoicePage({ params, searchParams }: PageProps<"/invoices/[no]">) {
  const user = await requireUser();
  const no = (await params).no;
  const [inv] = await sql<{ id: number; school_id: number; invoice_no: string; period: string; issued_on: Date; due_on: Date; amount: number; discount: number; fine: number; paid: number; status: string; kind: string; student_id: number; student_name: string; admission_no: string; class_label: string; guardian_name: string | null; school_name: string; school_address: string }[]>`
    select i.*, s.full_name as student_name, s.admission_no, coalesce(c.name || se.name, '—') as class_label, g.name as guardian_name, sc.name as school_name, sc.address as school_address
    from invoices i join students s on s.id = i.student_id left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id
    left join guardians g on g.id = s.guardian_id join schools sc on sc.id = i.school_id where i.invoice_no = ${no}`;
  if (!inv || !(await canViewStudentFees(user, inv.student_id))) notFound();
  const staff = user.role === "school_admin" || user.role === "accountant", sp = await searchParams;
  const [corrections, mayCorrect, fees, [opening], lines, pay] = await Promise.all([
    sql<{ id: number; kind: string; amount: number; reason: string; effective_on: string; who: string | null }[]>`select a.id, a.kind, a.amount, a.reason, a.effective_on::text, u.name as who from invoice_adjustments a left join users u on u.id = a.created_by where a.invoice_id = ${inv.id} order by a.id`,
    staff && user.schoolId ? can(user as typeof user & { schoolId: number }, "fees.refund") : false,
    getSetting(inv.school_id, "fees"), user.role === "parent" || user.role === "student" ? [] : sql<{ file_name: string; source_ref: string; cutover_on: string; batch_id: number; approver: string | null }[]>`select b.file_name, o.source_ref, o.cutover_on::text, o.batch_id, u.name as approver from opening_balances o join import_batches b on b.id = o.batch_id left join users u on u.id = o.approved_by where o.invoice_id = ${inv.id}`, sql<{ description: string; amount: number }[]>`select description, amount from invoice_lines where invoice_id = ${inv.id} order by id`, schoolPaymentText(inv.school_id)]);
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
            {inv.discount > 0 && <tr className="border-b border-line"><td className="py-2">Concession and discounts</td><td className="text-right">− {pkr(inv.discount)}</td></tr>}
            {inv.fine > 0 && <tr className="border-b border-line"><td className="py-2">Late fine</td><td className="text-right">{pkr(inv.fine)}</td></tr>}
            <tr className="font-bold"><td className="py-2">Total</td><td className="text-right">{pkr(total)}</td></tr>
            <tr><td className="py-1 text-muted">Paid</td><td className="text-right text-muted">{pkr(inv.paid)}</td></tr>
            <tr className="text-[15px] font-bold text-brand"><td className="py-2">Balance due</td><td className="text-right">{pkr(balance)}</td></tr>
          </tbody>
        </table>
        {corrections.length > 0 && <div className="mt-5 text-[12px]"><p className="font-bold text-ink">Corrections</p><ul className="mt-1 space-y-1 text-muted">{corrections.map((c) => <li key={c.id}>{date(`${c.effective_on}T12:00:00`)}: {CORRECTION[c.kind]}, {pkr(c.amount)}. {c.reason}{staff && c.who ? ` (${c.who})` : ""}</li>)}</ul></div>}
        <p className="mt-6 text-[10px] text-muted">{[...pay.transfers.map((t) => `Transfer to ${t}.`), pay.text || "Pay at the school cash counter."].join(" ")} Quote the invoice number.</p>
      </Card>
      <div className="no-print mt-4 flex gap-2">
        <PrintButton>Print challan</PrintButton>
        {(user.role === "parent" || user.role === "student") && payableInvoice({ status: inv.status, balance }) && <ButtonLink href={`${feesPath(user)}/pay/${inv.invoice_no}`}>Pay online</ButtonLink>}
      </div>
      {mayCorrect && inv.status !== "void" && (
        <Card id="correct" className="no-print mt-6 p-6">
          <h2 className="text-[15px] font-bold text-ink">Correct this invoice</h2>
          <p className="mt-1 text-[12px] text-muted">What was billed stays on record. The correction counts in the month of its date, and the family is told.</p>
          <div className="mt-3 space-y-3 empty:hidden">{typeof sp.error === "string" && <Notice tone="coral">{CORRECT_ERR[sp.error] ?? "Something went wrong. Try again."}</Notice>}{sp.corrected && <Notice>The correction was saved.</Notice>}</div>
          <form action={adjustInvoice.bind(null, inv.invoice_no)} className="mt-4 grid gap-3 sm:grid-cols-2">
            <div><Label htmlFor="kind">What to do</Label><Select id="kind" name="kind" required defaultValue=""><option value="" disabled>Choose</option><option value="discount">Give a discount</option>{inv.fine > 0 && <option value="late_fee">Cancel the late fee</option>}<option value="charge">Add a charge</option>{inv.paid === 0 && balance > 0 && <option value="cancel">Cancel the whole invoice</option>}</Select></div>
            <div><Label htmlFor="amount">Amount (not needed to cancel)</Label><Input id="amount" name="amount" inputMode="decimal" /></div>
            <div><Label htmlFor="effective_on">Date</Label><Input id="effective_on" name="effective_on" type="date" /></div>
            <div><Label htmlFor="reason">Reason</Label><Input id="reason" name="reason" minLength={5} maxLength={300} required /></div>
            <div><SubmitButton pendingText="Saving…">Save the correction</SubmitButton></div>
          </form>
        </Card>
      )}
    </div>
  );
}
