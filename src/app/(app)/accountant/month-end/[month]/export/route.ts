import { bounded } from "@/lib/bounded";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dateTime } from "@/lib/format";
import { computeMonth, history, monthRows, versionDetail } from "@/lib/month-close";
import { blocks, isMonth, ISSUES, LINES, MONEY, monthLabel, netReceived, RECEIVABLE, SETTLEMENT, type LineKey } from "@/lib/month-close-core";
import { writeXlsx, XLSX_TYPE, type OutCell } from "@/lib/spreadsheet";

/** The month as a workbook: summary, issues and every entry. ?version gives an approved version exactly as it was approved. */
export const GET = bounded(async (req: Request, { params }: RouteContext<"/accountant/month-end/[month]/export">) => {
  const user = await requireSchoolUser(["accountant", "school_admin"]), month = (await params).month, wanted = Number(new URL(req.url).searchParams.get("version")) || 0;
  if (!isMonth(month)) return new Response("Not found", { status: 404 });
  const [row] = await monthRows(user.schoolId, month), v = wanted && row ? await versionDetail(user.schoolId, row.id, wanted) : null;
  if (wanted && !v) return new Response("Not found", { status: 404 });
  const data = v ?? { ...(await computeMonth(user.schoolId, month)), carried: row?.carried ?? {}, note: row?.note ?? "" };
  const [[school], students, events] = await Promise.all([sql<{ name: string }[]>`select name from schools where id = ${user.schoolId}`,
    sql<{ id: number; name: string; no: string }[]>`select id, full_name as name, admission_no as no from students where school_id = ${user.schoolId} and id = any(${[...new Set(data.detail.map((r) => r.s ?? 0))]}::int[])`, row ? history(user.schoolId, row.id) : []]);
  const names = new Map(students.map((s) => [s.id, s])), f = data.figures;
  const lines = (title: string, keys: string[]): OutCell[][] => [[title, "", "", ""], ...(keys as LineKey[]).map((k): OutCell[] => [LINES[k][0], f[k].amount, String(f[k].count), LINES[k][1]]), []];
  const summary: OutCell[][] = [["Fee month", monthLabel(month), "", ""], ["School", school.name], ["Status", v ? `Approved and closed, version ${v.version}` : "DRAFT. Not approved"],
    ["Prepared by", v ? `${v.prepared_name}, ${dateTime(v.prepared_at)}` : ""], ["Approved by", v ? `${v.approved_name}, ${dateTime(v.approved_at)}` : ""], ["Time zone", data.timezone], ["Note", data.note], [],
    ["Figure (PKR)", "Amount", "Entries", "Which date counts"], ...lines("What families owe", Object.keys(RECEIVABLE)), ["Overdue at the end of the month", f.overdue.amount, String(f.overdue.count), "Due by the last day"], [], ...lines("Money received", Object.keys(MONEY)), ["Net received", netReceived(f)], [], ...lines("Gateways and the bank", Object.keys(SETTLEMENT))];
  const entries = data.detail.map((r): OutCell[] => { const s = names.get(r.s ?? 0); return [LINES[r.k][0], r.d, r.ref, r.inv ?? "", s?.no ?? "", s?.name ?? "", r.m ?? "", r.note ?? "", r.a]; });
  const issues = data.issues.flatMap((i) => i.items.map((x): OutCell[] => [ISSUES[i.key][1], blocks(i) ? "Must be settled" : "Carried forward", x.ref, x.d, x.a, x.note, data.carried[i.key] ?? ""]));
  await audit(user, "fee_month.exported", "fee_month", month, { version: v?.version ?? "draft", rows: entries.length });
  return new Response(writeXlsx([
    { name: "Summary", rows: summary, widths: [44, 34, 10, 52] },
    { name: "Entries", rows: [["Figure", "Date", "Reference", "Invoice", "Admission no", "Student", "Method", "Details", "Amount"], ...entries], widths: [36, 12, 22, 18, 14, 26, 18, 40, 14] },
    { name: "Open issues", rows: [["Issue", "Treatment", "Reference", "Date", "Amount", "Details", "Reason for carrying it forward"], ...issues], widths: [40, 18, 24, 12, 14, 40, 50] },
    { name: "History", rows: [["When", "What", "Who", "Reason"], ...events.map((e) => [dateTime(e.created_at), e.action, e.user_name, e.reason])], widths: [24, 14, 24, 60] },
  ]), { headers: { "content-type": XLSX_TYPE, "content-disposition": `attachment; filename="fee-month-${month}-${v ? `v${v.version}` : "draft"}.xlsx"`, "cache-control": "no-store" } });
});
