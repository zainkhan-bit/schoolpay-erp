import type { Metadata } from "next";
import { BuilderLayout, StudentPicker } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Notice, Select } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { fillTemplate, getTemplate } from "@/lib/documents";
import { findStudentByAdmission, studentOptions } from "@/lib/queries/documents";
import { issueCertificate } from "../actions";

export const metadata: Metadata = { title: "Certificate builder · School Pay" };
const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
const LEAVING = "This is to certify that {{student_name}} ({{admission_no}}), child of {{guardian_name}}, was a bona fide student of {{school_name}} from {{admitted_on}} and studied up to {{class_name}}. All dues have been cleared.";

export default async function CertificateBuilder({ searchParams }: PageProps<"/admin/documents/certificate">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const kind = str(sp.kind) === "leaving_certificate" ? "leaving_certificate" : "completion_certificate";
  const [students, years, tpl, [school]] = await Promise.all([
    studentOptions(user.schoolId), sql<{ name: string }[]>`select name from academic_years where school_id = ${user.schoolId} order by starts_on desc`,
    getTemplate(user.schoolId, kind), sql<{ name: string }[]>`select name from schools where id = ${user.schoolId}`,
  ]);
  const ay = str(sp.academic_year) || years[0]?.name || "";
  const signatory = str(sp.signatory) || "Principal";
  const s = str(sp.student) ? await findStudentByAdmission(user.schoolId, str(sp.student)) : undefined;
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int + 101 as n from documents where school_id = ${user.schoolId}`;
  const preview = s ? fillTemplate(tpl?.body ?? LEAVING, { student_name: s.full_name, admission_no: s.admission_no, guardian_name: s.guardian ?? "", class_name: s.label ?? "", school_name: school.name, academic_year: ay, admitted_on: s.joined_on }) : "";
  return (
    <>
      <PageHeader title="Certificate builder" subtitle="Issue a verifiable completion or leaving certificate" />
      {sp.error && <div className="mb-4"><Notice tone="coral">Choose a student from the list (admission number) before issuing.</Notice></div>}
      <form action={issueCertificate}>
        <BuilderLayout
          summary={[["Certificate type", kind === "leaving_certificate" ? "School leaving" : "Completion"], ["Student", s?.full_name ?? "—"], ["Academic year", ay], ["Signatory", signatory], ["Serial number", `CED-${new Date().getFullYear()}-${String(n).padStart(4, "0")}`]]}
          steps={[{ label: "Preview template", done: !!preview }, { label: "Verify details", done: !!s }, { label: "Approval required", done: false }, { label: "Download PDF", done: false }]}
          actions={<><ButtonLink href="/admin/documents" variant="secondary">Cancel</ButtonLink><Button type="submit" formAction="/admin/documents/certificate" formMethod="get" variant="secondary">Preview</Button><Button type="submit">Issue certificate</Button></>}
          preview={preview && (
            <Card className="p-6"><CardHeader title="Preview" /><div className="mt-4 rounded-12 border-4 border-double border-brand p-8 text-center"><p className="text-[18px] font-bold text-brand">{school.name}</p><p className="mt-3 text-[20px] font-bold uppercase">{kind === "leaving_certificate" ? "School leaving certificate" : "Completion certificate"}</p><p className="mt-4 text-[13px] leading-6">{preview}</p></div></Card>
          )}
        >
          <Card className="p-6">
            <CardHeader title="Certificate details" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Certificate type" name="kind"><Select id="kind" name="kind" defaultValue={kind}><option value="completion_certificate">Completion certificate</option><option value="leaving_certificate">School leaving certificate</option></Select></FormField>
              <FormField label="Student" name="student"><StudentPicker students={students} defaultValue={str(sp.student)} /></FormField>
              <FormField label="Academic year" name="academic_year"><Select id="academic_year" name="academic_year" defaultValue={ay}>{years.map((y) => <option key={y.name}>{y.name}</option>)}</Select></FormField>
              <FormField label="Signatory" name="signatory"><Select id="signatory" name="signatory" defaultValue={signatory}><option>Principal</option><option>Vice Principal</option><option>Registrar</option></Select></FormField>
            </div>
          </Card>
        </BuilderLayout>
      </form>
    </>
  );
}
