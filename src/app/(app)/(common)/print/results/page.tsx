import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PrintToolbar, SchoolBanner } from "@/components/print/print-kit";
import { requireSchoolUser } from "@/lib/auth";
import { buildResults } from "@/lib/print-results";
import { getScale } from "@/lib/queries/exams";
import { examsFor, printableSections, schoolHead, sectionResults } from "@/lib/queries/print";

export const metadata: Metadata = { title: "Print result sheet · School Pay" };

/** Class result sheet (broadsheet): every student and subject on one landscape page. */
export default async function PrintResults({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireSchoolUser(["school_admin", "teacher"]);
  const sp = await searchParams;
  const [exams, sections, scale, head] = await Promise.all([examsFor(user.schoolId), printableSections(user), getScale(user.schoolId), schoolHead(user.schoolId)]);
  const exam = exams.find((e) => e.id === Number(sp.exam));
  const picked = sp.section === "all" ? sections : sections.filter((s) => s.id === Number(sp.section));
  if (!exam || !picked.length) notFound();
  const all = await Promise.all(picked.map(async (s) => {
    const d = await sectionResults(exam.id, s.id);
    return { s, d, rows: buildResults(d.students, d.marks, d.subjects, scale) };
  }));
  return (
    <>
      <PrintToolbar title={`Result sheet · ${exam.name}`} note={`${picked.length === 1 ? picked[0].label : `${picked.length} sections`} · one A4 landscape page per section${exam.status !== "published" ? " · not published yet" : ""}`} />
      {all.map(({ s, d, rows }) => {
        const pass = rows.filter((r) => r.percent != null && r.grade !== "F").length;
        return (
          <section key={s.id} className="sheet sheet-landscape" aria-label={`Result sheet ${s.label}`}>
            <SchoolBanner head={head} title="Result sheet" right={<p className="text-[10px]">{exam.name} · {d.label} · Class teacher: {d.teacher ?? "—"}</p>} />
            <table className="tight mt-2 w-full text-[9px] leading-tight">
              <thead>
                <tr className="bg-[#f1f3f5] text-[8px] uppercase">
                  <th className="cell">Roll</th><th className="cell text-left">Student</th>
                  {d.subjects.map((sub) => <th key={sub.subject_id} className="cell">{sub.subject}</th>)}
                  <th className="cell">Total</th><th className="cell">%</th><th className="cell">Grade</th><th className="cell">Pos.</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="cell text-center">{r.roll_no ?? "—"}</td><td className="cell whitespace-nowrap font-bold">{r.full_name}</td>
                    {d.subjects.map((sub) => { const m = r.marks.get(sub.subject_id); return <td key={sub.subject_id} className="cell text-center">{m ? (m.marks ?? "—") : ""}</td>; })}
                    <td className="cell text-center font-bold">{r.obtained}/{r.total}</td><td className="cell text-center">{r.percent == null ? "—" : r.percent.toFixed(1)}</td>
                    <td className="cell text-center font-bold">{r.grade ?? "—"}</td><td className="cell text-center">{r.percent == null ? "—" : r.position}</td>
                  </tr>
                ))}
                <tr className="bg-[#f8f9fa] font-bold">
                  <td className="cell" /><td className="cell">Class average</td>
                  {d.subjects.map((sub) => <td key={sub.subject_id} className="cell text-center">{sub.avg ?? "—"}</td>)}
                  <td className="cell" colSpan={4}>Passed {pass} of {rows.length}</td>
                </tr>
              </tbody>
            </table>
            <div className="mt-6 flex justify-between text-[10px] font-bold">{["Class teacher", "Exam coordinator", "Principal"].map((x) => <span key={x} className="w-40 border-t border-[#333] pt-1 text-center">{x}</span>)}</div>
          </section>
        );
      })}
    </>
  );
}
