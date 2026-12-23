import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MarksSheet } from "@/components/features/marks-sheet";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { Tabs } from "@/components/ui/tabs";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getMarkSheet, getScale, listExams } from "@/lib/queries/exams";

export const metadata: Metadata = { title: "Mark sheet · School Pay" };

export default async function SheetPage({ searchParams }: PageProps<"/admin/exams/sheet">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const examId = Number(sp.exam), classId = Number(sp.class), subjectId = Number(sp.subject);
  if (![examId, classId, subjectId].every((n) => Number.isInteger(n) && n > 0)) notFound();
  const exam = (await listExams(user.schoolId)).find((e) => e.id === examId);
  const sections = await sql<{ id: number; label: string; teacher: string | null }[]>`
    select se.id, c.name || se.name as label, e.name as teacher from sections se join classes c on c.id = se.class_id
    left join section_subjects ss on ss.section_id = se.id and ss.subject_id = ${subjectId} left join employees e on e.id = ss.teacher_id
    where c.id = ${classId} and c.school_id = ${user.schoolId} and ss.id is not null order by se.name`;
  const [subject] = await sql<{ name: string }[]>`select name from subjects where id = ${subjectId} and school_id = ${user.schoolId}`;
  if (!exam || !sections.length || !subject) notFound();
  const section = sections.find((s) => s.id === Number(sp.section)) ?? sections[0];
  const [rows, scale] = await Promise.all([getMarkSheet(examId, section.id, subjectId), getScale(user.schoolId)]);
  const back = `/admin/exams/sheet?exam=${examId}&class=${classId}&subject=${subjectId}&section=${section.id}`;
  return (
    <>
      <PageHeader title={`${section.label} · ${subject.name}`} subtitle={`${exam.name} · subject teacher ${section.teacher ?? "not assigned"}`} actions={<ButtonLink href={`/admin/exams?exam=${examId}`} variant="secondary" size="sm">Back to results</ButtonLink>} />
      {sp.saved && <div className="mb-4"><Notice>Marks saved.</Notice></div>}
      {sp.error === "range" && <div className="mb-4"><Notice tone="coral">{String(sp.n)} value(s) were outside 0 to max and were not saved.</Notice></div>}
      <Tabs current={String(section.id)} items={sections.map((s) => ({ label: s.label, value: String(s.id), href: `/admin/exams/sheet?exam=${examId}&class=${classId}&subject=${subjectId}&section=${s.id}` }))} />
      <Card className="mt-4 p-5">
        <CardHeader title="Mark sheet" subtitle={exam.status === "published" ? "Results are published. Changes show to families immediately." : "Admin corrections are recorded in the audit log"} />
        <MarksSheet examId={examId} sectionId={section.id} subjectId={subjectId} rows={rows} back={back} scale={scale} />
      </Card>
    </>
  );
}
