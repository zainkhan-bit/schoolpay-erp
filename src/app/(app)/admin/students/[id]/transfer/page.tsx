import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { SubmitButton } from "@/components/ui/submit";
import { transferStudent } from "@/lib/actions/school";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { date, pkr, todayISO } from "@/lib/format";

export const metadata: Metadata = { title: "Student transfer · School Pay" };
const ERR: Record<string, string> = { kind: "Choose transfer or withdrawal.", to_campus_id: "Choose a different, active destination campus.", effective_on: "Choose the effective date.", reason: "Give a reason (at least 10 characters).", dues: "This student has unpaid fees. Confirm you have checked the dues.", inactive: "Only active students can be transferred." };

export default async function TransferPage({ params, searchParams }: PageProps<"/admin/students/[id]/transfer">) {
  const user = await requireSchoolUser(["school_admin"]);
  const id = Number((await params).id);
  const sp = await searchParams;
  const [s] = await sql<{ id: number; full_name: string; admission_no: string; status: string; campus: string | null; campus_id: number | null; cls: string; dues: number; attendance: number; exams: number }[]>`
    select s.id, s.full_name, s.admission_no, s.status, c.name as campus, s.campus_id, cl.name || se.name as cls,
      coalesce((select sum(amount - discount + fine - paid) from invoices where student_id = s.id and status in ('unpaid','partial','overdue')), 0)::float as dues,
      (select count(*) from attendance where student_id = s.id)::int as attendance, (select count(*) from exam_marks where student_id = s.id)::int as exams
    from students s left join campuses c on c.id = s.campus_id left join sections se on se.id = s.section_id left join classes cl on cl.id = se.class_id
    where s.id = ${id} and s.school_id = ${user.schoolId}`;
  if (!s) notFound();
  const campuses = await sql<{ id: number; name: string }[]>`select id, name from campuses where school_id = ${user.schoolId} and status = 'active' and id is distinct from ${s.campus_id} order by name`;
  const history = await sql<{ id: number; kind: string; from_c: string | null; to_c: string | null; effective_on: string; reason: string }[]>`
    select t.id, t.kind, f.name as from_c, tc.name as to_c, t.effective_on::text, t.reason from student_transfers t left join campuses f on f.id = t.from_campus_id left join campuses tc on tc.id = t.to_campus_id
    where t.student_id = ${s.id} order by t.created_at desc`;
  return (
    <>
      <PageHeader title="Student transfer" subtitle={`Transfer or withdraw ${s.full_name} (${s.admission_no}) · ${s.cls}`} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Please check the form."}</Notice></div>}
      {s.status !== "active" && <div className="mb-4"><Notice tone="amber">This student is {s.status}. Only active students can be transferred.</Notice></div>}
      <form action={transferStudent.bind(null, s.id)}>
        <BuilderLayout
          summary={[["Current campus", s.campus ?? "—"], ["Outstanding dues", <span key="d" className={s.dues > 0 ? "text-[#a23b22]" : ""}>{pkr(s.dues)}</span>], ["Attendance records", s.attendance], ["Exam marks", s.exams]]}
          steps={[{ label: "Check dues", done: s.dues === 0 }, { label: "Preserve academic history", done: true }, { label: "Choose destination", done: false }, { label: "Record reason", done: false }]}
          actions={<><SubmitButton disabled={s.status !== "active"}>Confirm transfer</SubmitButton><ButtonLink href={`/admin/students/${s.id}`} variant="secondary">Cancel</ButtonLink></>}
        >
          <Card className="p-6">
            <CardHeader title="Transfer or withdraw a student" subtitle="Attendance, results, fees and documents stay on the record either way" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Type" name="kind"><Select id="kind" name="kind" defaultValue="transfer"><option value="transfer">Move to another campus</option><option value="withdrawal">Withdraw from school</option></Select></FormField>
              <FormField label="Destination campus" name="to_campus_id" hint="(campus transfers only)"><Select id="to_campus_id" name="to_campus_id" defaultValue="0"><option value="0">Select campus</option>{campuses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></FormField>
              <FormField label="Effective date" name="effective_on"><Input id="effective_on" name="effective_on" type="date" required defaultValue={todayISO()} /></FormField>
              <FormField label="Reason" name="reason" className="sm:col-span-2"><Textarea id="reason" name="reason" rows={3} required placeholder="Enter reason" /></FormField>
              {s.dues > 0 && <label className="flex items-start gap-2 text-[12px] text-ink sm:col-span-2"><input type="checkbox" name="dues_ack" className="mt-[2px]" /> I have checked the outstanding dues of {pkr(s.dues)} with the accounts office.</label>}
            </div>
          </Card>
          {history.length > 0 && (
            <Card className="p-6">
              <CardHeader title="Transfer history" />
              <div className="mt-3"><DataTable rows={history} rowKey={(r) => r.id} columns={[
                { key: "k", header: "Type", cell: (r) => <StatusBadge status={r.kind === "transfer" ? "approved" : "inactive"} label={r.kind} /> },
                { key: "f", header: "From", cell: (r) => r.from_c ?? "—" },
                { key: "t", header: "To", cell: (r) => r.to_c ?? "Left school" },
                { key: "d", header: "Effective", cell: (r) => date(r.effective_on) },
                { key: "r", header: "Reason", cell: (r) => r.reason },
              ]} /></div>
            </Card>
          )}
        </BuilderLayout>
      </form>
    </>
  );
}
