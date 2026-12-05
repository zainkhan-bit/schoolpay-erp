import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PrintToolbar, SchoolBanner } from "@/components/print/print-kit";
import { requireSchoolUser } from "@/lib/auth";
import { date, longDate } from "@/lib/format";
import { dateSheet, examsFor, type DateSheetRow, printableSections, schoolHead } from "@/lib/queries/print";

export const metadata: Metadata = { title: "Print date sheets · School Pay" };

/** Exam date sheets, one page per class (each section of the class gets the same sheet once). */
export default async function PrintDateSheet({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireSchoolUser(["school_admin", "teacher"]);
  const sp = await searchParams;
  const [exams, sections, head] = await Promise.all([examsFor(user.schoolId), printableSections(user), schoolHead(user.schoolId)]);
  const exam = exams.find((e) => e.id === Number(sp.exam));
  if (!exam) notFound();
  const classIds = [...new Set((sp.class === "all" ? sections : sections.filter((s) => s.class_id === Number(sp.class))).map((s) => s.class_id))];
  if (!classIds.length) notFound();
  const rows = await dateSheet(exam.id, classIds);
  const byClass = new Map<number, DateSheetRow[]>();
  for (const r of rows) byClass.set(r.class_id, [...(byClass.get(r.class_id) ?? []), r]);
  return (
    <>
      <PrintToolbar title={`Date sheet · ${exam.name}`} note={`${byClass.size} class${byClass.size === 1 ? "" : "es"} · one A4 page per class`} />
      {byClass.size === 0 && <p className="sheet text-center text-[13px] text-muted">No date sheet yet. Generate it from Exams → Date sheet first.</p>}
      {[...byClass.values()].map((list) => (
        <section key={list[0].class_id} className="sheet" aria-label={`Date sheet ${list[0].class_name}`}>
          <SchoolBanner head={head} title="Date sheet" right={<p className="text-[10px]">{exam.name} · {list[0].class_name}</p>} />
          <table className="mt-4 w-full text-[12px]">
            <thead><tr className="bg-[#f1f3f5] text-left text-[9px] uppercase"><th className="cell">Date</th><th className="cell">Day</th><th className="cell">Subject</th><th className="cell">Time</th><th className="cell">Duration</th><th className="cell">Room</th></tr></thead>
            <tbody>
              {list.map((r, i) => (
                <tr key={i}>
                  <td className="cell font-bold">{date(r.on_date + "T12:00:00")}</td>
                  <td className="cell">{longDate(r.on_date + "T12:00:00").split(" ")[0].replace(",", "")}</td>
                  <td className="cell font-bold">{r.subject}</td><td className="cell">{r.starts_at}</td><td className="cell">{r.duration_min} min</td><td className="cell">{r.room}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="mt-6 list-disc pl-5 text-[10px] text-[#444]">
            <li>Students must reach the exam hall 15 minutes before the paper starts.</li>
            <li>Bring your admission card. Phones and smart watches are not allowed in the hall.</li>
          </ul>
          <div className="mt-14 flex justify-end text-[10px] font-bold"><span className="w-40 border-t border-[#333] pt-1 text-center">Principal</span></div>
        </section>
      ))}
    </>
  );
}
