import { sql } from "@/lib/db";
import { pct, todayISO } from "@/lib/format";
import { gradeFor, type GradeBand } from "@/lib/grading";
import { examPolicy, judgeResults } from "@/lib/passing";
import { getReportCard, type Exam } from "@/lib/queries/exams";

/** One student's report card for an exam: subjects, grades, class average, attendance and position. */
export async function ReportCard({ exam, studentId, scale, position, classSize }: { exam: Exam; studentId: number; scale: GradeBand[]; position?: number; classSize?: number }) {
  const [[s], { subjects, att }] = await Promise.all([
    sql<{ school_id: number; full_name: string; admission_no: string; roll_no: number | null; label: string; guardian: string | null; school: string; teacher: string | null }[]>`
      select s.school_id, s.full_name, s.admission_no, r.roll_no, c.name || ' ' || se.name as label, g.name as guardian, sc.name as school, e.name as teacher
      from exam_roster r join students s on s.id = r.student_id join sections se on se.id = r.section_id join classes c on c.id = se.class_id join schools sc on sc.id = s.school_id
      left join guardians g on g.id = s.guardian_id left join employees e on e.id = coalesce(standing_teacher_on(se.id, ${exam.ends_on}), standing_teacher_on(se.id, ${todayISO()})) where r.exam_id = ${exam.id} and s.id = ${studentId}`,
    getReportCard(exam.id, studentId),
  ]);
  const done = subjects.filter((x) => x.marks != null);
  const obtained = done.reduce((a, x) => a + Number(x.marks), 0);
  const total = done.reduce((a, x) => a + Number(x.max_marks), 0);
  const overall = total ? (obtained / total) * 100 : null;
  const g = gradeFor(overall, scale);
  // the outcome is shown once it is official, judged by the percentage the exam was published with
  const policy = exam.status === "published" ? await examPolicy(s.school_id, exam) : null;
  // without a record of that percentage nothing is worked out again: only an outcome already recorded is shown
  const [saved] = policy?.missing === "original" ? await sql<{ outcome: string; flag: string | null }[]>`select outcome, flag from promotion_cases where exam_id = ${exam.id} and student_id = ${studentId} and outcome in ('pass','fail','pending')` : [];
  const verdict = !policy ? null : policy.percent !== null ? (await judgeResults(sql, { examId: exam.id, studentIds: [studentId], scale, policy })).get(studentId)!.decision.outcome : saved ? (saved.flag ? "review" : saved.outcome) : null;
  const RESULT: Record<string, string> = { pass: "Pass", fail: "Not passed", review: "Under review", pending: "Pending" };
  return (
    <article className="mx-auto max-w-[760px] rounded-16 border border-line bg-paper p-8 shadow-card print:shadow-none">
      <header className="flex items-start justify-between border-b-2 border-brand pb-4">
        <div><p className="text-[20px] font-bold text-brand">{s.school}</p><p className="text-[12px] text-muted">Report card · {exam.name} ({exam.term})</p></div>
        <div className="text-right"><p className="text-[28px] font-bold text-ink">{g?.grade ?? "—"}</p><p className="text-[11px] text-muted">{overall != null ? `${overall.toFixed(1)}%` : "Incomplete"}</p></div>
      </header>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-[12px] sm:grid-cols-4">
        {[["Student", s.full_name], ["Admission no.", s.admission_no], ["Class", s.label], ["Roll no.", s.roll_no ?? "—"], ["Guardian", s.guardian ?? "—"], ["Class teacher", s.teacher ?? "—"], ["Attendance", att.days ? pct(att.present, att.days) : "—"], ["Position", position ? `${position} of ${classSize}` : "—"], ...(verdict ? [["Result", RESULT[verdict] ?? "—"]] : []), ...(policy ? [["Passing threshold", policy.percent === null ? "Original threshold unavailable" : `${policy.percent}%`]] : [])].map(([k, v]) => (
          <div key={String(k)}><dt className="text-[10px] font-bold text-muted uppercase">{k}</dt><dd className="font-bold text-ink">{v}</dd></div>
        ))}
      </dl>
      <table className="mt-6 w-full text-[12px]">
        <thead><tr className="bg-canvas text-left text-[10px] font-bold text-muted uppercase"><th className="rounded-l-8 px-3 py-2">Subject</th><th className="text-right">Marks</th><th className="text-right">Max</th><th className="text-right">Class avg</th><th className="text-right">Highest</th><th className="rounded-r-8 px-3 text-right">Grade</th></tr></thead>
        <tbody>
          {subjects.map((x) => {
            const sg = x.marks != null ? gradeFor((Number(x.marks) / Number(x.max_marks)) * 100, scale) : null;
            return (
              <tr key={x.subject} className="border-b border-line">
                <td className="px-3 py-2 font-bold text-ink">{x.subject}</td>
                <td className="text-right">{x.marks ?? "—"}</td><td className="text-right text-muted">{x.max_marks}</td>
                <td className="text-right text-muted">{x.class_avg ?? "—"}</td><td className="text-right text-muted">{x.class_high ?? "—"}</td>
                <td className="px-3 text-right font-bold">{sg?.grade ?? "—"}</td>
              </tr>
            );
          })}
          <tr className="font-bold"><td className="px-3 py-2">Total</td><td className="text-right">{obtained}</td><td className="text-right">{total}</td><td colSpan={2} /><td className="px-3 text-right">{g?.grade ?? "—"}</td></tr>
        </tbody>
      </table>
      <p className="mt-6 rounded-12 bg-mint px-4 py-3 text-[12px] text-brand"><b>Remarks:</b> {verdict === "fail" ? "Below the passing percentage." : g ? g.remark : "Some subjects are still being marked."}</p>
      <footer className="mt-12 flex justify-between text-[11px]"><span className="w-40 border-t border-ink pt-1 text-center font-bold">Class teacher</span><span className="w-40 border-t border-ink pt-1 text-center font-bold">Principal</span><span className="w-40 border-t border-ink pt-1 text-center font-bold">Parent / guardian</span></footer>
    </article>
  );
}
