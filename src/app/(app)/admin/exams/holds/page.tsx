import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { DataTable } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dateTime } from "@/lib/format";
import { listExams } from "@/lib/queries/exams";
import { addHold, releaseHold } from "../actions";

export const metadata: Metadata = { title: "Held results · School Pay" };
const ERR: Record<string, string> = {
  form: "Enter the admission number and a reason of at least 3 characters.", student: "No student with that admission number was in this exam.", exists: "This student’s result is already held for this exam.",
};

export default async function HoldsPage({ searchParams }: PageProps<"/admin/exams/holds">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const exams = await listExams(user.schoolId);
  const exam = exams.find((e) => e.id === Number(sp.exam)) ?? exams[0];
  const rows = exam ? await sql<{ id: number; student_id: number; student: string; admission_no: string; kind: string; reason: string; by: string | null; created_at: string; released_at: string | null; released_by: string | null }[]>`
    select h.id, s.id as student_id, s.full_name as student, s.admission_no, h.kind, h.reason, u.name as by, h.created_at::text, h.released_at::text, r.name as released_by
    from result_holds h join students s on s.id = h.student_id left join users u on u.id = h.created_by left join users r on r.id = h.released_by
    where h.school_id = ${user.schoolId} and h.exam_id = ${exam.id} order by (h.released_at is null) desc, h.id desc limit 200` : [];
  return (
    <>
      <PageHeader title="Withheld and supplementary results" subtitle="Families see that the result is held, not the marks. Promotion waits until the hold is released." />
      <div className="mb-4 space-y-3">
        {typeof sp.error === "string" && <Notice tone="coral">{ERR[sp.error] ?? "Something went wrong."}</Notice>}
        {sp.saved && <Notice>Result held.</Notice>}
        {sp.released && <Notice>Result released. Promotion was checked again for this student.</Notice>}
      </div>
      {!exam ? <Card className="p-6 text-[13px] text-muted">Create an exam first.</Card> : (
        <>
          <div className="mb-6"><Tabs current={String(exam.id)} items={exams.map((e) => ({ label: `${e.term} · ${e.name}`, value: String(e.id), href: `/admin/exams/holds?exam=${e.id}` }))} /></div>
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
            <Card className="min-w-0 p-5">
              <CardHeader title={exam.name} subtitle={exam.is_final ? "Final exam: held students are not promoted" : "Holds here don’t affect promotion"} />
              <div className="mt-3"><DataTable rows={rows} rowKey={(r) => r.id} caption="Held results" empty="No results are held for this exam." columns={[
                { key: "s", header: "Student", cell: (r) => <><Link href={`/admin/students/${r.student_id}`} className="font-bold hover:text-brand">{r.student}</Link><span className="block text-[11px] text-muted">{r.admission_no}</span></> },
                { key: "k", header: "Type", cell: (r) => <Badge tone={r.released_at ? "gray" : r.kind === "withheld" ? "coral" : "amber"}>{r.kind === "withheld" ? "Withheld" : "Supplementary"}</Badge> },
                { key: "r", header: "Reason", cell: (r) => r.reason },
                { key: "b", header: "Held by", cell: (r) => <>{r.by ?? "—"}<span className="block text-[11px] text-muted">{dateTime(r.created_at)}</span></> },
                { key: "a", header: "Status", cell: (r) => r.released_at ? <>Released<span className="block text-[11px] text-muted">{r.released_by}, {dateTime(r.released_at)}</span></> : (
                  <form action={releaseHold.bind(null, r.id)}><ConfirmButton variant="secondary" title={`Release ${r.student}’s result?`} confirmLabel="Release result" body={<>Families can see it once the exam is published. {r.kind === "supplementary" ? "Enter the supplementary marks on the mark sheet first. " : ""}{exam.is_final ? "Promotion is then worked out from the current marks." : ""}</>}>Release</ConfirmButton></form>
                ) },
              ]} /></div>
            </Card>
            <Card className="p-5">
              <CardHeader title="Hold a result" />
              <form action={addHold.bind(null, exam.id)} className="mt-4 space-y-3">
                <FormField label="Admission number" name="admission_no"><Input id="admission_no" name="admission_no" required maxLength={40} placeholder="ADM-0001" /></FormField>
                <FormField label="Type" name="kind"><Select id="kind" name="kind"><option value="withheld">Withheld</option><option value="supplementary">Waiting for supplementary exam</option></Select></FormField>
                <FormField label="Reason" name="reason"><Textarea id="reason" name="reason" rows={3} required minLength={3} maxLength={300} /></FormField>
                <SubmitButton className="w-full" pendingText="Saving…">Hold result</SubmitButton>
              </form>
            </Card>
          </div>
        </>
      )}
    </>
  );
}
