import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ReportCard } from "@/components/features/report-card";
import { PageHeader } from "@/components/shell/page-header";
import { PrintButton } from "@/components/ui/print-button";
import { canViewStudent } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { rank } from "@/lib/grading";
import { getScale, getSectionResults, listExams } from "@/lib/queries/exams";

export const metadata: Metadata = { title: "Report card · School Pay" };

export default async function ReportCardPage({ params }: PageProps<"/report-cards/[exam]/[student]">) {
  const user = await requireUser();
  const p = await params;
  const studentId = Number(p.student);
  if (!user.schoolId || !["school_admin", "teacher", "parent", "student"].includes(user.role) || !(await canViewStudent(user, studentId))) notFound();
  const exam = (await listExams(user.schoolId)).find((e) => e.id === Number(p.exam));
  if (!exam) notFound();
  const family = user.role === "parent" || user.role === "student";
  if (family && exam.status !== "published") notFound();
  const [s] = await sql<{ section_id: number; full_name: string }[]>`select section_id, full_name from students where id = ${studentId}`;
  const [results, scale] = await Promise.all([getSectionResults(exam.id, s.section_id), getScale(user.schoolId)]);
  const ranks = rank(results, (r) => (r.total ? r.obtained / r.total : 0));
  const me = results.find((r) => r.student_id === studentId);
  return (
    <>
      <div className="no-print"><PageHeader title={`Report card · ${s.full_name}`} subtitle={exam.name} actions={<PrintButton>Print / save PDF</PrintButton>} /></div>
      <ReportCard exam={exam} studentId={studentId} scale={scale} position={me ? ranks.get(me) : undefined} classSize={results.length} />
    </>
  );
}
