import { Badge } from "@/components/ui/badge";
import { SubmitButton } from "@/components/ui/submit";
import { saveMarks } from "@/app/(app)/admin/exams/actions";
import { gradeFor, type GradeBand } from "@/lib/grading";
import type { SheetRow } from "@/lib/queries/exams";

/** Editable marks sheet. Blank = not entered, AB = absent. Values outside 0..max are rejected on save. */
export function MarksSheet({ examId, sectionId, subjectId, rows, back, scale, readOnly = false, fixedMax = false }: {
  examId: number; sectionId: number; subjectId: number; rows: SheetRow[]; back: string; scale: GradeBand[]; readOnly?: boolean; fixedMax?: boolean;
}) {
  const max = rows[0]?.max_marks ?? 100;
  const entered = rows.filter((r) => r.marks != null);
  const avg = entered.length ? entered.reduce((a, r) => a + Number(r.marks), 0) / entered.length : 0;
  return (
    <form action={saveMarks.bind(null, examId, sectionId, subjectId, back)}>
      <div className="mt-4 flex flex-wrap items-center gap-3 text-[12px] text-muted">
        <span><b className="text-ink">{entered.length}</b> / {rows.length} entered</span>
        <span>Average <b className="text-ink">{avg.toFixed(1)}</b></span>
        <label className="flex items-center gap-2">Max marks <input name="max_marks" type="number" min={5} max={200} defaultValue={max} readOnly={readOnly || fixedMax} className="h-8 w-20 rounded-8 border border-line px-2 text-ink" /></label>
        <span>Type <b>AB</b> for absent</span>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[600px] text-left text-[12px]">
          <thead><tr className="bg-canvas text-[10px] font-bold text-muted uppercase"><th className="rounded-l-12 px-4 py-[10px]">Roll</th><th>Student</th><th>Marks</th><th>Grade</th><th className="rounded-r-12">Remarks</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const invalid = r.marks != null && (r.marks > r.max_marks || r.marks < 0);
              const g = r.marks != null && !invalid ? gradeFor((r.marks / r.max_marks) * 100, scale) : null;
              return (
                <tr key={r.student_id} className={`border-b border-line last:border-0 ${invalid ? "bg-coral-soft" : ""}`}>
                  <td className="px-4 py-2 text-muted">{r.roll_no ?? "—"}</td>
                  <td className="py-2"><b className="text-ink">{r.full_name}</b><br /><span className="text-muted">{r.admission_no}</span></td>
                  <td className="py-2">
                    <input name={`m_${r.student_id}`} aria-label={`Marks for ${r.full_name}`} defaultValue={r.remarks === "Absent" && r.marks === 0 ? "AB" : r.marks ?? ""} readOnly={readOnly} inputMode="decimal"
                      className={`h-9 w-20 rounded-8 border px-2 text-right text-ink ${invalid ? "border-coral" : r.marks == null ? "border-amber" : "border-line"}`} />
                    {invalid && <span className="ml-2 text-[10px] font-bold text-[#a23b22]">Above max</span>}
                  </td>
                  <td className="py-2">{g ? <Badge tone={g.grade === "F" ? "coral" : g.min >= 80 ? "mint" : "blue"}>{g.grade}</Badge> : <span className="text-muted">—</span>}</td>
                  <td className="py-2"><input name={`r_${r.student_id}`} aria-label={`Remarks for ${r.full_name}`} defaultValue={r.remarks} readOnly={readOnly} className="h-9 w-full max-w-64 rounded-8 border border-line px-2" /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!readOnly && <div className="mt-4 flex justify-end"><SubmitButton pendingText="Saving…">Save marks</SubmitButton></div>}
    </form>
  );
}
