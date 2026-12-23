import { bounded } from "@/lib/bounded";
import { audit, getUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { listTransfers, readTransferFilter } from "@/lib/queries/transfers";

/** CSV of every transfer matching the filters on the page. */
export const GET = bounded(async (req: Request) => {
  const user = await getUser();
  if (!user?.schoolId || user.role !== "school_admin") return new Response("Forbidden", { status: 403 });
  const { filter: f } = await readTransferFilter(user.schoolId, Object.fromEntries(new URL(req.url).searchParams));
  if (f.range.error) return new Response(f.range.error, { status: 400 });
  const { rows } = await listTransfers(user.schoolId, f, { pageSize: 100_000 });
  await audit(user, "report.exported", "report", "transfers", { type: f.type, status: f.status, basis: f.basis, from: f.range.from, to: f.range.to, count: rows.length });
  const csv = toCsv(
    ["Admission no", "Student", "Class", "Type", "Status", "From", "To", "Date recorded", "Effective date", "Reason", "Dues at transfer (PKR)", "Recorded by"],
    rows.map((r) => [r.admission_no, r.student, r.class_label, r.type, r.state, r.from_place, r.to_place, r.recorded_on, r.effective_on, r.reason, r.dues, r.recorded_by]),
  );
  return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="transfers-by-${f.basis}-date.csv"`, "cache-control": "no-store" } });
});
