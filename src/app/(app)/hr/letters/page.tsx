import { requirePermission } from "@/lib/permissions";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { fillTemplate, getTemplate } from "@/lib/documents";
import { date, longDate, pkr, todayISO } from "@/lib/format";
import { getEmployee, listDepartments, listEmployees } from "@/lib/queries/hr";
import { createLetter } from "./actions";

export const metadata: Metadata = { title: "Offer & appointment letters · School Pay" };
const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function LettersPage({ searchParams }: PageProps<"/hr/letters">) {
  const user = await requireSchoolUser(["hr_officer", "school_admin"]);
  await requirePermission(user, "documents.issue");
  const sp = await searchParams;
  const kind = str(sp.kind) === "appointment_letter" ? "appointment_letter" : "offer_letter";
  const emp = Number(str(sp.employee) || str(sp.employee_id)) ? await getEmployee(user.schoolId, Number(str(sp.employee) || str(sp.employee_id))) : undefined;
  const v = {
    candidate_name: str(sp.candidate_name), designation: str(sp.designation) || emp?.designation || "Teacher", department: str(sp.department) || emp?.department || "",
    joining_date: str(sp.joining_date) || todayISO(), salary: str(sp.salary) || String(emp ? emp.basic_salary + emp.allowances : 65000), approver: str(sp.approver) || "Principal", deadline: str(sp.deadline),
  };
  const [employees, departments, tpl, recent] = await Promise.all([
    listEmployees(user.schoolId), listDepartments(user.schoolId), getTemplate(user.schoolId, kind),
    sql<{ serial_no: string; title: string; issued_at: string; status: string }[]>`select serial_no, title, issued_at::text, status from documents where school_id = ${user.schoolId} and kind in ('offer_letter','appointment_letter') order by issued_at desc limit 8`,
  ]);
  const name = emp?.name ?? (v.candidate_name || "Candidate name");
  const preview = fillTemplate(tpl?.body ?? "", {
    employee_name: name, designation: v.designation, department: v.department || "—", school_name: "your school", salary: pkr(Number(v.salary)),
    joining_date: longDate(v.joining_date), deadline: v.deadline ? longDate(v.deadline) : "seven days from the date of this letter",
  });
  const steps = [
    { label: "Contract terms", done: !!v.designation && !!v.department && Number(v.salary) > 0 },
    { label: "Probation", done: true },
    { label: "Preview letter", done: !!(emp || v.candidate_name) },
    { label: "Send for approval", done: false },
  ];

  return (
    <>
      <PageHeader title="Offer & appointment letters" subtitle="Draft, preview and issue verifiable HR letters" />
      {sp.error && <div className="mb-4"><Notice tone="coral">Required fields must be completed: candidate or employee, position, department, joining date and salary.</Notice></div>}
      <form action={createLetter} className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <Card className="p-6">
            <CardHeader title="Letter details" subtitle="Choose an existing employee or type a new candidate" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Letter type" name="kind"><Select id="kind" name="kind" defaultValue={kind}><option value="offer_letter">Offer letter</option><option value="appointment_letter">Appointment letter</option></Select></FormField>
              <FormField label="Existing employee" name="employee_id"><Select id="employee_id" name="employee_id" defaultValue={emp?.id ?? ""}><option value="">New candidate</option>{employees.map((e) => <option key={e.id} value={e.id}>{e.name} · {e.employee_no}</option>)}</Select></FormField>
              <FormField label="Candidate" name="candidate_name" hint="if new"><Input id="candidate_name" name="candidate_name" defaultValue={v.candidate_name} placeholder="Sara Khan" /></FormField>
              <FormField label="Position" name="designation"><Input id="designation" name="designation" defaultValue={v.designation} required /></FormField>
              <FormField label="Department" name="department"><Input id="department" name="department" list="deps" defaultValue={v.department} required /><datalist id="deps">{departments.map((d) => <option key={d} value={d} />)}</datalist></FormField>
              <FormField label="Joining date" name="joining_date"><Input id="joining_date" name="joining_date" type="date" defaultValue={v.joining_date} required /></FormField>
              <FormField label="Monthly gross salary (PKR)" name="salary"><Input id="salary" name="salary" type="number" min={1} defaultValue={v.salary} required /></FormField>
              <FormField label="Approver" name="approver"><Select id="approver" name="approver" defaultValue={v.approver}><option>Principal</option><option>Vice Principal</option><option>HR Officer</option></Select></FormField>
              <FormField label="Accept by" name="deadline" hint="offer letters"><Input id="deadline" name="deadline" type="date" defaultValue={v.deadline} /></FormField>
            </div>
          </Card>
          <Card className="p-6">
            <CardHeader title="Preview" subtitle="Updates when you press Preview" />
            <div className="mt-4 rounded-12 border border-line bg-canvas p-6 text-[13px] leading-6 whitespace-pre-line text-ink">{preview}</div>
          </Card>
        </div>
        <div className="space-y-6">
          <Card className="p-5">
            <CardHeader title="Workflow checklist" subtitle="Required checks and next actions" />
            <ol className="mt-4 space-y-3">
              {steps.map((s, i) => (
                <li key={s.label} className="flex items-center gap-3 text-[12px]"><span className={`flex size-6 items-center justify-center rounded-full text-[11px] font-bold ${s.done ? "bg-brand text-paper" : "bg-canvas text-muted"}`}>{i + 1}</span><span className="font-bold text-ink">{s.label}</span></li>
              ))}
            </ol>
            <dl className="mt-5 space-y-2 border-t border-line pt-4 text-[12px]">
              <div className="flex justify-between"><dt className="text-muted">Candidate</dt><dd className="font-bold">{name}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Position</dt><dd className="font-bold">{v.designation}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Joining date</dt><dd className="font-bold">{date(v.joining_date)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Salary</dt><dd className="font-bold">{pkr(Number(v.salary))}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Approver</dt><dd className="font-bold">{v.approver}</dd></div>
            </dl>
          </Card>
          <Card className="p-5">
            <CardHeader title="Review & validation" subtitle="Required fields must be completed. Changes are recorded in the audit log." />
            <div className="mt-4 flex gap-2">
              <Button type="submit" formAction="/hr/letters" formMethod="get" variant="secondary" className="flex-1">Preview</Button>
              <Button type="submit" className="flex-1">Create letter</Button>
            </div>
          </Card>
          <Card className="p-5">
            <CardHeader title="Recent letters" />
            <ul className="mt-3">{recent.map((r) => <li key={r.serial_no} className="flex items-center justify-between gap-2 border-b border-line py-3 text-[12px] last:border-0"><Link href={`/documents/${r.serial_no}`} className="font-bold text-ink hover:text-brand">{r.title}</Link><Badge tone={r.status === "issued" ? "mint" : "coral"}>{r.status}</Badge></li>)}</ul>
          </Card>
        </div>
      </form>
    </>
  );
}
