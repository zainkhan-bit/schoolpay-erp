import { bounded } from "@/lib/bounded";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getBatch } from "@/lib/import";
import { writeXlsx, XLSX_TYPE } from "@/lib/spreadsheet";

const LABEL: Record<string, string> = { ready: "Ready", fix: "Needs correction", decide: "Needs a decision", skipped: "Left out", imported: "Imported", failed: "Failed" };

/** The lines of the file with what is wrong or what happened to each. Has the original columns, so corrected lines can be uploaded as they are. */
export const GET = bounded(async (req: Request, { params }: RouteContext<"/move-from-excel/[id]/report">) => {
  const user = await requireSchoolUser(["school_admin", "accountant"]), b = await getBatch(user.schoolId, Number((await params).id));
  if (!b) return new Response("Not found", { status: 404 });
  const problems = new URL(req.url).searchParams.get("show") !== "all";
  const rows = await sql<{ sheet: number; row_no: number; raw: Record<string, string>; state: string; problems: string[]; notes: string[]; source_ref: string; admission_no: string | null; invoice_no: string | null; amount: number | null }[]>`
    select r.sheet, r.row_no, r.raw, r.state, r.problems, r.notes, r.source_ref, s.admission_no, i.invoice_no, i.amount from import_rows r left join students s on s.id = r.student_id left join invoices i on i.id = r.invoice_id
    where r.batch_id = ${b.id} and r.school_id = ${user.schoolId} and r.source_key <> '' ${problems ? sql`and r.state in ('fix','decide','failed')` : sql``} order by r.sheet, r.row_no`;
  const sheets = b.sheets.map((s, i) => ({ name: s.name, rows: [[...s.headers, "Result", "What to do", "Row in your file", ...(problems ? [] : ["Reference", "Admission number in SchoolPay", "Opening balance invoice", "Opening balance"])],
    ...rows.filter((r) => r.sheet === i).map((r) => [...s.headers.map((h) => r.raw[h] ?? ""), LABEL[r.state], [...r.problems, ...r.notes].join(" "), String(r.row_no), ...(problems ? [] : [r.source_ref, r.admission_no, r.invoice_no, r.amount])])] })).filter((s) => s.rows.length > 1);
  await audit(user, "import.report_downloaded", "import_batch", b.id, { rows: rows.length });
  return new Response(writeXlsx(sheets.length ? sheets : [{ name: "Report", rows: [["Result"], ["No lines need correction."]] }]), { headers: { "content-type": XLSX_TYPE, "content-disposition": `attachment; filename="import-${b.id}-${problems ? "corrections" : "all-rows"}.xlsx"`, "cache-control": "no-store" } });
});
