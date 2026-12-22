import { bounded } from "@/lib/bounded";
import { audit, getUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { can } from "@/lib/permissions";
import { getFeeRecords, readFeeFilter } from "@/lib/queries/fee-records";

/** CSV of every fee record matching the filters on the page, with the same totals. */
export const GET = bounded(async (req: Request) => {
  const user = await getUser();
  if (!user?.schoolId || !["accountant", "school_admin"].includes(user.role) || !(await can(user, "reports.view"))) return new Response("Forbidden", { status: 403 });
  const { filter: f } = await readFeeFilter(user.schoolId, Object.fromEntries(new URL(req.url).searchParams));
  if (f.range.error) return new Response(f.range.error, { status: 400 });
  const { rows, totals } = await getFeeRecords(user.schoolId, f, { pageSize: 100_000 });
  await audit(user, "report.exported", "report", "fee-records", { basis: f.basis, status: f.status, class: f.classId, section: f.sectionId, from: f.range.from, to: f.range.to, asOf: f.basis === "balance" ? f.asOf : undefined, count: rows.length });
  const csv = f.basis === "paid"
    ? toCsv(["Receipt", "Payment date", "Admission no", "Student", "Class", "Invoice", "Period", "Method", "Received (PKR)", "Refunded (PKR)", "Net (PKR)"], [
        ...rows.map((r) => [r.receipt_no, r.received_on, r.admission_no, r.student, r.class_label, r.invoice_no, r.period, r.method, r.received, r.refunded, r.received - r.refunded]),
        ["Total", "", "", `${totals.count} payments`, "", "", "", "", totals.received, totals.refunded, totals.received - totals.refunded],
      ])
    : toCsv(["Invoice", "Admission no", "Student", "Class", "Period", "Issued", "Due", "Billed (PKR)", "Paid (PKR)", "Balance (PKR)", "Status"], [
        ...rows.map((r) => [r.invoice_no, r.admission_no, r.student, r.class_label, r.period, r.issued_on, r.due_on, r.billed, r.paid, r.balance, r.state]),
        ["Total", "", `${totals.count} invoices`, "", "", "", "", totals.billed, totals.paid, totals.balance, ""],
      ]);
  const name = f.basis === "balance" ? `fees-balance-${f.asOf}` : `fees-by-${f.basis === "paid" ? "payment" : "due"}-date${f.range.from ? `-${f.range.from}` : ""}${f.range.to ? `-to-${f.range.to}` : ""}`;
  return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}.csv"`, "cache-control": "no-store" } });
});
