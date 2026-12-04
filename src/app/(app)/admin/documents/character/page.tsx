import type { Metadata } from "next";
import { BuilderLayout, StudentPicker } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { fillTemplate, getTemplate } from "@/lib/documents";
import { date, todayISO } from "@/lib/format";
import { findStudentByAdmission, studentOptions } from "@/lib/queries/documents";
import { issueCharacter } from "../actions";

export const metadata: Metadata = { title: "Character certificate · School Pay" };
const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function CharacterCertificate({ searchParams }: PageProps<"/admin/documents/character">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const [students, tpl] = await Promise.all([studentOptions(user.schoolId), getTemplate(user.schoolId, "character_certificate")]);
  const s = str(sp.student) ? await findStudentByAdmission(user.schoolId, str(sp.student)) : undefined;
  const period = str(sp.enrollment_period) || (s ? `${s.joined_on.slice(0, 4)}–${new Date().getFullYear()}` : "");
  const conduct = str(sp.conduct) || "Good";
  const issue = str(sp.issue_date) || todayISO();
  const remarks = str(sp.remarks) || "Good moral conduct";
  const preview = s ? fillTemplate(tpl?.body ?? "", { student_name: s.full_name, admission_no: s.admission_no, pronoun: "they" }) : "";
  return (
    <>
      <PageHeader title="Character certificate" subtitle="Conduct certificate with a unique verification code" />
      {sp.error && <div className="mb-4"><Notice tone="coral">Choose a student and a conduct rating.</Notice></div>}
      <form action={issueCharacter}>
        <BuilderLayout
          summary={[["Student", s?.full_name ?? "—"], ["Enrolment period", period || "—"], ["Conduct", conduct], ["Issue date", date(issue)], ["Remarks", remarks]]}
          steps={[{ label: "Review wording", done: !!preview }, { label: "Principal approval", done: false }, { label: "Unique verification code", done: false }]}
          actions={<>
            <ButtonLink href="/admin/documents" variant="secondary">Cancel</ButtonLink>
            <Button type="submit" formAction="/admin/documents/character" formMethod="get" variant="secondary">Preview</Button>
            <Button type="submit" name="draft" value="1" variant="secondary">Save for approval</Button>
            <Button type="submit">Generate certificate</Button>
          </>}
          preview={preview && <Card className="p-6"><CardHeader title="Wording" /><p className="mt-4 rounded-12 bg-canvas p-5 text-[13px] leading-6">{preview}</p></Card>}
        >
          <Card className="p-6">
            <CardHeader title="Certificate details" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Student" name="student" className="sm:col-span-2"><StudentPicker students={students} defaultValue={str(sp.student)} /></FormField>
              <FormField label="Enrolment period" name="enrollment_period"><Input id="enrollment_period" name="enrollment_period" defaultValue={period} placeholder="2022–2026" /></FormField>
              <FormField label="Conduct" name="conduct"><Select id="conduct" name="conduct" defaultValue={conduct}><option>Excellent</option><option>Good</option><option>Satisfactory</option></Select></FormField>
              <FormField label="Issue date" name="issue_date"><Input id="issue_date" name="issue_date" type="date" defaultValue={issue} /></FormField>
              <FormField label="Remarks" name="remarks"><Input id="remarks" name="remarks" defaultValue={remarks} /></FormField>
            </div>
          </Card>
        </BuilderLayout>
      </form>
    </>
  );
}
