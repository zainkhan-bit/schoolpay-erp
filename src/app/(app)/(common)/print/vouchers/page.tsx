import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { batches, PrintToolbar, SchoolBanner } from "@/components/print/print-kit";
import { requireSchoolUser } from "@/lib/auth";
import { schoolPaymentText } from "@/lib/checkout";
import { date, pkr } from "@/lib/format";
import { countVouchers, loadVouchers, printableSections, schoolHead, type SchoolHead, type Voucher } from "@/lib/queries/print";
import { getSetting } from "@/lib/settings";

export const metadata: Metadata = { title: "Print fee vouchers · School Pay" };

const BATCH = 150;
const COPIES = ["Bank copy", "School copy", "Parent copy"] as const;

export default async function PrintVouchers({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireSchoolUser(["school_admin", "accountant"]);
  const sp = await searchParams;
  const period = typeof sp.period === "string" ? sp.period : "";
  if (!period) notFound();
  const sectionId = Number(sp.section) || undefined;
  const open = sp.open !== "0";
  const page = Math.max(1, Number(sp.page) || 1);
  const [fees, head, pay, sections, total] = await Promise.all([getSetting(user.schoolId, "fees"), schoolHead(user.schoolId), schoolPaymentText(user.schoolId), printableSections(user), countVouchers(user.schoolId, { period, sectionId, open })]);
  if (sectionId && !sections.some((s) => s.id === sectionId)) notFound();
  const rows = await loadVouchers(user.schoolId, { period, sectionId, open }, (page - 1) * BATCH, BATCH);
  const scope = sectionId ? sections.find((s) => s.id === sectionId)!.label : "Whole school";
  const qs = (p: number) => `/print/vouchers?period=${encodeURIComponent(period)}${sectionId ? `&section=${sectionId}` : ""}&open=${open ? 1 : 0}&page=${p}`;
  return (
    <>
      <PrintToolbar title={`Fee vouchers · ${period}`} note={`${scope} · ${total} voucher${total === 1 ? "" : "s"}${open ? " with a balance" : ""} · three copies per A4 landscape page${total > BATCH ? ` · printed in batches of ${BATCH}` : ""}`}
        parts={batches(total, BATCH, page, qs)} />
      {rows.length === 0 && <p className="sheet text-center text-[13px] text-muted">No vouchers match. Generate invoices for {period} first, or include paid vouchers.</p>}
      {rows.map((v) => (
        <section key={v.id} className="sheet sheet-landscape" aria-label={`Voucher ${v.invoice_no}`}>
          <div className="grid grid-cols-3">
            {COPIES.map((c, i) => <div key={c} className={i ? "cut-line pl-4" : "pr-4"}><VoucherCopy v={v} head={head} pay={pay} fees={fees} copy={c} /></div>)}
          </div>
        </section>
      ))}
    </>
  );
}

function VoucherCopy({ v, head, pay, fees, copy }: { v: Voucher; head: SchoolHead; fees: { lateFee: number; lateFeeGraceDays: number }; pay: Awaited<ReturnType<typeof schoolPaymentText>>; copy: string }) {
  const total = v.amount - v.discount + v.fine;
  const balance = Math.max(0, total - v.paid);
  return (
    <div className="text-[10px] leading-snug">
      <SchoolBanner head={head} title="Fee voucher" right={<p className="text-[9px] font-bold text-[#555]">{copy}</p>} />
      <div className="mt-2 flex items-center justify-between">
        <p className="font-mono text-[12px] font-bold">{v.invoice_no}</p>
        <p className="text-[9px] uppercase">{v.status === "paid" ? "Paid" : v.status === "overdue" ? "Overdue" : v.status === "partial" ? "Part paid" : "Unpaid"}</p>
      </div>
      <dl className="mt-2 grid grid-cols-[72px_1fr] gap-y-[2px]">
        <dt className="text-[#555]">Student</dt><dd className="font-bold">{v.student}</dd>
        <dt className="text-[#555]">Class / roll</dt><dd>{v.class_label} · {v.roll_no ?? "—"}</dd>
        <dt className="text-[#555]">Admission</dt><dd>{v.admission_no}</dd>
        <dt className="text-[#555]">Guardian</dt><dd>{v.guardian ?? "—"}</dd>
        <dt className="text-[#555]">Fee month</dt><dd className="font-bold">{v.period}</dd>
        <dt className="text-[#555]">Issued / due</dt><dd>{date(v.issued_on + "T12:00:00")} · <b>{date(v.due_on + "T12:00:00")}</b></dd>
      </dl>
      <table className="mt-2 w-full">
        <tbody>
          {v.lines.map((l, i) => <tr key={i}><td className="cell">{l.d}</td><td className="cell text-right">{pkr(l.a)}</td></tr>)}
          {v.discount > 0 && <tr><td className="cell">Concession</td><td className="cell text-right">− {pkr(v.discount)}</td></tr>}
          {v.fine > 0 && <tr><td className="cell">Late fine</td><td className="cell text-right">{pkr(v.fine)}</td></tr>}
          {v.paid > 0 && <tr><td className="cell">Already paid</td><td className="cell text-right">− {pkr(v.paid)}</td></tr>}
          <tr className="font-bold"><td className="cell">Payable by due date</td><td className="cell text-right">{pkr(balance)}</td></tr>
          {fees.lateFee > 0 && v.fine === 0 && balance > 0 && <tr><td className="cell">{fees.lateFeeGraceDays > 0 ? `More than ${fees.lateFeeGraceDays} days late` : "After due date"}</td><td className="cell text-right">{pkr(balance + fees.lateFee)}</td></tr>}
        </tbody>
      </table>
      <p className="mt-2 text-[8.5px] text-[#555]">{[...pay.transfers.map((t) => `Transfer to ${t}.`), pay.text || "Pay at the school cash counter."].join(" ")} Quote the voucher number.</p>
      <div className="mt-5 flex justify-between text-[8.5px] text-[#555]"><span className="border-t border-[#999] pt-1">Cashier / bank stamp</span><span className="border-t border-[#999] pt-1">Date received</span></div>
    </div>
  );
}
