import { requirePermission } from "@/lib/permissions";
import type { Metadata } from "next";
import { MarksSheet } from "@/components/features/marks-sheet";
import { Threshold } from "@/components/features/threshold";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty";
import { Notice } from "@/components/ui/form";
import { StatCard } from "@/components/ui/stat";
import { Tabs } from "@/components/ui/tabs";
import { requireSchoolUser } from "@/lib/auth";
import { examPolicy } from "@/lib/passing";
import { getMarkSheet, getScale, listExams } from "@/lib/queries/exams";
import { getTeacher, mySections } from "@/lib/queries/teacher";

export const metadata: Metadata = { title: "Gradebook · School Pay" };

export default async function Gradebook({ searchParams }: PageProps<"/teacher/gradebook">) {
  const user = await requireSchoolUser(["teacher"]);
  await requirePermission(user, "exams.enter_marks");
  const sp = await searchParams;
  const t = await getTeacher(user.id);
  const exams = (await listExams(user.schoolId)).filter((e) => e.status !== "scheduled");
  const exam = exams.find((e) => e.id === Number(sp.exam)) ?? exams.find((e) => e.status !== "published") ?? exams[0];
  const pairs = (await mySections(user.schoolId, t.employeeId)).flatMap((s) => s.subjects.map((sub) => ({ key: `${s.id}-${sub.id}`, sectionId: s.id, subjectId: sub.id, label: `${s.label} ${sub.name}`, section: s.label, subject: sub.name })));
  const pair = pairs.find((p) => p.key === sp.class) ?? pairs[0];
  if (!exam || !pair) return <><PageHeader title="Gradebook" /><Card className="p-6"><EmptyState title="Nothing to grade yet" body="Marks open here once an exam starts and you have a subject assigned." /></Card></>;
  const [rows, scale, policy] = await Promise.all([getMarkSheet(exam.id, pair.sectionId, pair.subjectId), getScale(user.schoolId), examPolicy(user.schoolId, exam)]);
  const max = rows[0]?.max_marks ?? 100;
  const entered = rows.filter((r) => r.marks !== null);
  const avg = entered.length ? entered.reduce((a, r) => a + (100 * Number(r.marks)) / Number(r.max_marks), 0) / entered.length : 0;
  const invalid = rows.filter((r) => r.marks !== null && Number(r.marks) > Number(r.max_marks)).length;
  const back = `/teacher/gradebook?exam=${exam.id}&class=${pair.key}`;
  const locked = exam.status === "published";
  return (
    <>
      <PageHeader title="Gradebook" subtitle={`${exam.term} · ${pair.label}`} />
      {sp.saved && <div className="mb-4"><Notice>Marks saved.</Notice></div>}
      {sp.error === "range" && <div className="mb-4"><Notice tone="coral">{String(sp.n)} value(s) were outside 0 to the maximum and were not saved.</Notice></div>}
      {sp.error === "published" && <div className="mb-4"><Notice tone="coral">Results are published. Ask the school office to correct marks.</Notice></div>}
      {sp.error === "access" && <div className="mb-4"><Notice tone="coral">You don’t teach this class.</Notice></div>}
      <div className="mb-4 flex flex-wrap gap-4">
        <Tabs current={String(exam.id)} items={exams.map((e) => ({ label: e.name, value: String(e.id), href: `/teacher/gradebook?exam=${e.id}&class=${pair.key}` }))} />
      </div>
      <div className="mb-4"><Tabs current={pair.key} items={pairs.map((p) => ({ label: p.label, value: p.key, href: `/teacher/gradebook?exam=${exam.id}&class=${p.key}` }))} /></div>
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Students" value={rows.length} note={pair.section} />
        <StatCard label="Marks entered" value={entered.length} note={rows.length - entered.length ? `${rows.length - entered.length} missing` : "Complete"} tone={rows.length - entered.length ? "amber" : "brand"} />
        <StatCard label="Average" value={`${avg.toFixed(1)}%`} note={pair.subject} />
        <StatCard label="Validation" value={invalid} note={invalid ? "Need correction" : "All within range"} tone={invalid ? "coral" : "brand"} />
      </div>
      <Card className="p-5">
        <CardHeader title="Score entry" subtitle={locked ? "Results are published. Marks are read-only." : "Type AB for absent"} />
        <p className={`mt-2 text-[12px] ${policy.percent === null ? "text-[#8a5a12]" : "text-muted"}`}>Maximum marks: <b className="text-ink">{max}</b> · <Threshold policy={policy} max={max} />{policy.missing === "setup" && " Ask the school office to set the passing percentage for this academic year."}</p>
        <MarksSheet examId={exam.id} sectionId={pair.sectionId} subjectId={pair.subjectId} rows={rows} back={back} scale={scale} readOnly={locked} fixedMax />
      </Card>
    </>
  );
}
