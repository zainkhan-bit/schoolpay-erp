import type { Metadata } from "next";
import Link from "next/link";
import { ReportCard } from "@/components/features/report-card";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Select } from "@/components/ui/form";
import { PrintButton } from "@/components/ui/print-button";
import { requireSchoolUser } from "@/lib/auth";
import { gradeFor, rank } from "@/lib/grading";
import { getScale, getSectionResults, listExams } from "@/lib/queries/exams";
import { listSectionsWithClass } from "@/lib/queries/students";

export const metadata: Metadata = { title: "Report cards · School Pay" };

export default async function ReportCardsPage({ searchParams }: PageProps<"/admin/exams/report-cards">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const [exams, sections, scale] = await Promise.all([listExams(user.schoolId), listSectionsWithClass(user.schoolId), getScale(user.schoolId)]);
  const exam = exams.find((e) => e.id === Number(sp.exam)) ?? exams.find((e) => e.status !== "scheduled") ?? exams[0];
  const section = sections.find((s) => s.id === Number(sp.section)) ?? sections.find((s) => s.label.endsWith("6A")) ?? sections[0];
  const results = await getSectionResults(exam.id, section.id);
  const ranks = rank(results, (r) => (r.total ? r.obtained / r.total : 0));
  const printing = sp.print === "1";
  const qs = `exam=${exam.id}&section=${section.id}`;
  return (
    <>
      <div className="no-print">
        <PageHeader title="Report cards" subtitle={`${exam.name} · ${section.label} · ${results.length} students`} actions={printing ? <PrintButton>Print all</PrintButton> : <ButtonLink href={`/admin/exams/report-cards?${qs}&print=1`} size="sm">Generate all report cards</ButtonLink>} />
        <form action="/admin/exams/report-cards" className="mb-6 flex flex-wrap gap-2">
          <Select name="exam" defaultValue={exam.id} aria-label="Exam" className="w-64">{exams.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>
          <Select name="section" defaultValue={section.id} aria-label="Section" className="w-40">{sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Select>
          <button className="h-[42px] rounded-12 border border-line bg-paper px-4 text-[12px] font-bold">Show</button>
        </form>
      </div>
      {printing ? (
        <div className="space-y-8">{results.map((r) => <ReportCard key={r.student_id} exam={exam} studentId={r.student_id} scale={scale} position={ranks.get(r)} classSize={results.length} />)}</div>
      ) : (
        <Card className="p-5">
          <CardHeader title="Class results" subtitle="Position is by overall percentage" />
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-[12px]">
              <thead><tr className="bg-canvas text-[10px] font-bold text-muted uppercase"><th className="rounded-l-12 px-4 py-[10px]">Pos.</th><th>Student</th><th className="text-right">Marks</th><th className="text-right">%</th><th className="text-center">Grade</th><th className="rounded-r-12 px-4 text-right">Card</th></tr></thead>
              <tbody>
                {[...results].sort((a, b) => ranks.get(a)! - ranks.get(b)!).map((r) => {
                  const p = r.total ? (r.obtained / r.total) * 100 : 0;
                  return (
                    <tr key={r.student_id} className="border-b border-line last:border-0">
                      <td className="px-4 py-2 font-bold">{ranks.get(r)}</td>
                      <td className="py-2"><b className="text-ink">{r.full_name}</b> <span className="text-muted">{r.admission_no}</span>{r.missing > 0 && <Badge tone="amber" className="ml-2">{r.missing} missing</Badge>}</td>
                      <td className="text-right">{r.obtained} / {r.total}</td><td className="text-right">{p.toFixed(1)}</td>
                      <td className="text-center font-bold">{gradeFor(p, scale)?.grade}</td>
                      <td className="px-4 text-right"><Link className="text-[11px] font-bold text-brand hover:underline" href={`/report-cards/${exam.id}/${r.student_id}`}>Open →</Link></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
