import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PrintToolbar, SchoolBanner } from "@/components/print/print-kit";
import { requireSchoolUser } from "@/lib/auth";
import { gradeFor } from "@/lib/grading";
import { buildResults } from "@/lib/print-results";
import { getScale } from "@/lib/queries/exams";
import { examsFor, printableSections, schoolHead, sectionResults } from "@/lib/queries/print";

export const metadata: Metadata = { title: "Print report cards · School Pay" };

export default async function PrintReportCards({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireSchoolUser(["school_admin", "teacher"]);
  const sp = await searchParams;
  const [exams, sections, scale, head] = await Promise.all([examsFor(user.schoolId), printableSections(user), getScale(user.schoolId), schoolHead(user.schoolId)]);
  const exam = exams.find((e) => e.id === Number(sp.exam));
  const section = sections.find((s) => s.id === Number(sp.section));
  if (!exam || !section) notFound();
  if (user.role === "teacher" && exam.status !== "published") notFound();
  const data = await sectionResults(exam.id, section.id);
  const rows = buildResults(data.students, data.marks, data.subjects, scale);
  const only = Number(sp.student) || 0;
  const list = only ? rows.filter((r) => r.id === only) : rows;
  return (
    <>
      <PrintToolbar title={`Report cards · ${exam.name}`} note={`${data.label} · ${list.length} card${list.length === 1 ? "" : "s"}, one per A4 page${exam.status !== "published" ? " · results not published yet (preview)" : ""}`} />
      {list.map((r) => {
        const att = r.days ? Math.round((100 * r.present) / r.days) : null;
        return (
          <section key={r.id} className="sheet" aria-label={`Report card ${r.full_name}`}>
            <SchoolBanner head={head} title="Report card" right={<p className="text-[10px]">{exam.name} · {exam.term}</p>} />
            <div className="mt-3 grid grid-cols-4 gap-2 text-[11px]">
              {([["Student", r.full_name], ["Admission no.", r.admission_no], ["Class", data.label], ["Roll no.", r.roll_no ?? "—"], ["Guardian", r.guardian ?? "—"], ["Class teacher", data.teacher ?? "—"],
                ["Attendance", att == null ? "—" : `${att}% (${r.present}/${r.days})`], ["Position", r.percent == null ? "—" : `${r.position} of ${rows.length}`]] as const).map(([k, v]) => (
                <div key={k}><p className="text-[8.5px] font-bold uppercase text-[#666]">{k}</p><p className="font-bold">{v}</p></div>
              ))}
            </div>
            <table className="mt-4 w-full text-[11px]">
              <thead><tr className="bg-[#f1f3f5] text-left text-[9px] uppercase"><th className="cell">Subject</th><th className="cell text-right">Marks</th><th className="cell text-right">Out of</th><th className="cell text-right">%</th><th className="cell text-right">Class avg</th><th className="cell text-right">Highest</th><th className="cell text-center">Grade</th></tr></thead>
              <tbody>
                {data.subjects.map((sub) => {
                  const m = r.marks.get(sub.subject_id);
                  if (!m) return null;
                  const p = m.marks != null && m.max_marks ? (Number(m.marks) / Number(m.max_marks)) * 100 : null;
                  return (
                    <tr key={sub.subject_id}>
                      <td className="cell font-bold">{sub.subject}</td><td className="cell text-right">{m.marks ?? "—"}</td><td className="cell text-right">{m.max_marks}</td>
                      <td className="cell text-right">{p == null ? "—" : p.toFixed(0)}</td><td className="cell text-right">{sub.avg ?? "—"}</td><td className="cell text-right">{sub.high ?? "—"}</td>
                      <td className="cell text-center font-bold">{gradeFor(p, scale)?.grade ?? "—"}</td>
                    </tr>
                  );
                })}
                <tr className="font-bold"><td className="cell">Total</td><td className="cell text-right">{r.obtained}</td><td className="cell text-right">{r.total}</td><td className="cell text-right">{r.percent == null ? "—" : r.percent.toFixed(1)}</td><td className="cell" colSpan={2} /><td className="cell text-center">{r.grade ?? "—"}</td></tr>
              </tbody>
            </table>
            <p className="mt-4 rounded-8 border border-[#c9ced6] px-3 py-2 text-[11px]"><b>Remarks:</b> {r.missing ? "Some subjects are still being marked." : (r.remark ?? "—")}</p>
            <div className="mt-3 text-[9px] text-[#555]">Grading: {scale.map((g) => `${g.grade} ≥ ${g.min}%`).join(" · ")}</div>
            <div className="mt-14 flex justify-between text-[10px] font-bold">
              {["Class teacher", "Principal", "Parent / guardian"].map((x) => <span key={x} className="w-40 border-t border-[#333] pt-1 text-center">{x}</span>)}
            </div>
          </section>
        );
      })}
    </>
  );
}
