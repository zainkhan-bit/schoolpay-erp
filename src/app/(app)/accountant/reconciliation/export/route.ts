import { bounded } from "@/lib/bounded";
import { audit, requireSchoolUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { CHANNELS, readRecon, reconAttempts, reconPayments } from "@/lib/queries/reconciliation";

const LIMIT = 10_000;

/** The transactions or attempts on screen, with the same filters, as a spreadsheet. */
export const GET = bounded(async (req: Request) => {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const f = await readRecon(user.schoolId, Object.fromEntries(new URL(req.url).searchParams));
  // Timestamps are written in the school's own time zone, so a row's date agrees with the date filter.
  const local = (v: string | null) => (v ? new Intl.DateTimeFormat("sv-SE", { timeZone: f.range.timezone, dateStyle: "short", timeStyle: "short" }).format(new Date(v)) : "");
  let csv: string, count: number;
  if (f.view === "attempts") {
    const rows = await reconAttempts(user.schoolId, f, 1, LIMIT);
    count = rows.length;
    csv = toCsv(["Started", "Payment reference", "Provider reference", "Provider", "Account", "Mode", "Method", "Transfer reference", "Invoice", "Student", "Admission no.", "Amount", "Confirmed amount", "Status", "Receipt", "Gateway fee", "Net settlement", "Settlement date", "Last checked"],
      rows.map((r) => [local(r.created_at), r.reference, r.provider_ref ?? "", r.gateway, r.account ?? "", r.mode, CHANNELS[r.method] ?? r.method, r.transfer_ref ?? "", r.invoice_no, r.student, r.admission_no, r.amount, r.confirmed_amount ?? "", r.status, r.receipt_no ?? "", r.fee ?? "", r.net ?? "", r.settled_on ?? "", local(r.checked_at)]));
  } else {
    const { rows } = await reconPayments(user.schoolId, f, 1, LIMIT);
    count = rows.length;
    csv = toCsv(["Collected", "Receipt", "Provider", "Account", "Method", "Reference", "Payment reference", "Invoice", "Student", "Admission no.", "Amount", "Refunded", "Gateway fee", "Net settlement", "Settlement date", "Status", "Reconciled"],
      rows.map((r) => [local(r.received_at), r.receipt_no, r.gateway ?? "", r.account ?? "", CHANNELS[r.channel] ?? r.channel, r.reference, r.order_ref ?? "", r.invoice_no ?? "", r.student, r.admission_no, r.amount, r.refunded, r.fee ?? "", r.net ?? "", r.settled_on ?? "", r.status, r.reconciled ? "Yes" : "No"]));
  }
  await audit(user, "export.reconciliation", "report", "statement.csv", { count, view: f.view });
  return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${f.view === "attempts" ? "payment-attempts" : "statement"}-${f.range.today}.csv"` } });
});
