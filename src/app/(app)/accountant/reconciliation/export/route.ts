import { audit, requireSchoolUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { listOnline, parseRecon } from "../query";

export async function GET(req: Request) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const f = parseRecon(Object.fromEntries(new URL(req.url).searchParams));
  const rows = await listOnline(user.schoolId, { ...f, state: "all" });
  await audit(user, "export.reconciliation", "report", "statement.csv", { count: rows.length });
  const csv = toCsv(["Date", "Receipt", "Provider", "Reference", "Invoice", "Student", "Amount", "Status", "Reconciled"], rows.map((r) => [r.received_at.slice(0, 16), r.receipt_no, r.gateway ?? "", r.reference, r.invoice_no ?? "", r.full_name, r.amount, r.status, r.reconciled ? "Yes" : "No"]));
  return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="statement-${f.range}.csv"` } });
}
