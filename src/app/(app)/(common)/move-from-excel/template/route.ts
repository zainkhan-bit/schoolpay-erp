import { requireSchoolUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { FIELDS, type SheetKind } from "@/lib/import-core";
import { writeXlsx, XLSX_TYPE } from "@/lib/spreadsheet";

/** Empty templates. The examples are on their own sheet, so they can't be imported by mistake. */
export async function GET(req: Request) {
  await requireSchoolUser(["school_admin", "accountant"]);
  const type = new URL(req.url).searchParams.get("type") ?? "xlsx", head = (k: SheetKind) => FIELDS[k].map((f) => f.label);
  if (type in FIELDS) return file(toCsv(head(type as SheetKind), []), "text/csv; charset=utf-8", `schoolpay-${type}.csv`);
  const guide = (["students", "fees", "balances"] as const).flatMap((k) => [...FIELDS[k].map((f) => [{ students: "Students", fees: "Fees", balances: "Balances" }[k], f.label, f.required ? "Yes" : "No", f.example, f.help ?? ""])]);
  return file(writeXlsx([
    { name: "Students", rows: [head("students")] }, { name: "Fees", rows: [head("fees")] },
    { name: "Balances", rows: [head("balances")] },
    { name: "Instructions", rows: [["Sheet", "Column", "Required", "Example", "Note"], ...guide, ["Balances", "", "", "", "Use this sheet only for students whose balance is not on the Students sheet."]], widths: [12, 22, 10, 26, 80] },
  ]), XLSX_TYPE, "schoolpay-move-from-excel.xlsx");
}
const file = (body: BodyInit, type: string, name: string) => new Response(body, { headers: { "content-type": type, "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" } });
