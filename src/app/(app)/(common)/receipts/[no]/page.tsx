import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/ui/print-button";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { StatusBadge } from "@/components/ui/badge";
import { canViewStudentFees } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { dateTime, pkrExact as pkr, titleCase } from "@/lib/format";
import { getCounterReceipts, getReceipt } from "@/lib/queries/fees";
import { roleConfig } from "@/lib/roles";

export const metadata: Metadata = { title: "Payment receipt · School Pay" };

export default async function ReceiptPage({ params, searchParams }: PageProps<"/receipts/[no]">) {
  const user = await requireUser();
  const r = await getReceipt((await params).no);
  if (!r || !(await canViewStudentFees(user, r.student_id))) notFound();
  const isNew = !!(await searchParams).new;
  const receipts = isNew ? await getCounterReceipts(r.receipt_no, r.school_id, r.student_id) : [];
  const back = user.role === "parent" ? "/parent/fees" : user.role === "student" ? "/student/fees" : user.role === "accountant" ? "/accountant/collect" : user.role === "school_admin" ? "/admin/fees" : roleConfig[user.role].home;

  return (
    <div className="mx-auto max-w-[720px]">
      {isNew && <div className="no-print mb-4"><Notice>Payment recorded. {receipts.length > 1 ? "Receipts issued" : `Receipt ${r.receipt_no} has been issued.`}
        {receipts.length > 1 && <ul className="mt-2">{receipts.map((receipt) => <li key={receipt.receipt_no}><Link href={`/receipts/${receipt.receipt_no}`} className="underline">{receipt.receipt_no}</Link> · {pkr(receipt.amount)}</li>)}</ul>}
      </Notice></div>}
      <Card className="p-8">
        <div className="flex items-start justify-between gap-4 border-b border-line pb-6">
          <div className="flex items-center gap-3">
            <span className="flex size-12 items-center justify-center rounded-full bg-brand text-[15px] font-bold text-paper">SP</span>
            <div>
              <p className="text-[20px] font-bold text-ink">{r.school_name}</p>
              <p className="text-[11px] text-muted">{r.school_address} · {r.school_phone}</p>
            </div>
          </div>
          <div className="text-right">
            <p className="text-[10px] font-bold text-muted">PAYMENT RECEIPT</p>
            <p className="text-[18px] font-bold text-brand">{r.receipt_no}</p>
            <StatusBadge status={r.status} />
          </div>
        </div>
        <dl className="mt-6 grid gap-4 text-[12px] sm:grid-cols-2">
          <div><dt className="text-muted">Student</dt><dd className="text-[14px] font-bold text-ink">{r.student_name}</dd><dd className="text-muted">{r.class_label} · {r.admission_no}</dd></div>
          <div><dt className="text-muted">Guardian</dt><dd className="text-[14px] font-bold text-ink">{r.guardian_name ?? "—"}</dd></div>
          <div><dt className="text-muted">Invoice</dt><dd className="font-bold text-ink">{r.invoice_no ?? "—"} · {r.period ?? ""}</dd></div>
          <div><dt className="text-muted">Received</dt><dd className="font-bold text-ink">{dateTime(r.received_at)}</dd></div>
          <div><dt className="text-muted">Method</dt><dd className="font-bold text-ink">{r.gateway ?? titleCase(r.method)}{r.reference ? ` · ${r.reference}` : ""}</dd></div>
          <div><dt className="text-muted">Received by</dt><dd className="font-bold text-ink">{r.cashier ?? "Online gateway"}</dd></div>
          {r.payment_reference && <div><dt className="text-muted">Payment reference</dt><dd className="font-bold break-all text-ink">{r.payment_reference}</dd></div>}
        </dl>
        <div className="mt-6 flex items-center justify-between rounded-12 bg-mint px-5 py-4">
          <span className="text-[13px] font-bold text-brand-dark">Amount received</span>
          <span className="text-[24px] font-bold text-brand-dark">{pkr(r.amount)}</span>
        </div>
        {r.invoice_balance !== null && (
          <p className="mt-3 text-right text-[12px] text-muted">Balance remaining on this invoice: <strong className="text-ink">{pkr(r.invoice_balance)}</strong></p>
        )}
        <p className="mt-8 text-[10px] text-muted">This is a computer-generated receipt and does not need a signature.</p>
      </Card>
      <div className="no-print mt-4 flex gap-2">
        <PrintButton>Print receipt</PrintButton>
        <ButtonLink href={back} variant="secondary">Back</ButtonLink>
      </div>
    </div>
  );
}
