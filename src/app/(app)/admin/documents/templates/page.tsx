import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { Tabs } from "@/components/ui/tabs";
import { requireSchoolUser } from "@/lib/auth";
import { DOC_KINDS, getTemplate } from "@/lib/documents";
import { saveTemplate } from "../actions";

export const metadata: Metadata = { title: "Template library · School Pay" };
const KINDS = ["completion_certificate", "character_certificate", "leaving_certificate", "id_card", "offer_letter", "appointment_letter"];
const FIELDS = ["student_name", "admission_no", "class_name", "guardian_name", "pronoun", "date_of_birth", "academic_year", "school_name", "issue_date", "employee_name", "designation", "department", "salary", "joining_date", "deadline"];

export default async function TemplatesPage({ searchParams }: PageProps<"/admin/documents/templates">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const kind = KINDS.includes(String(sp.kind)) ? String(sp.kind) : KINDS[0];
  const t = await getTemplate(user.schoolId, kind);
  return (
    <>
      <PageHeader title="Template library" subtitle="Wording, signatories and branding used when documents are issued" />
      {sp.saved && <div className="mb-4"><Notice>Template saved. New documents use it straight away.</Notice></div>}
      <Tabs current={kind} items={KINDS.map((k) => ({ label: DOC_KINDS[k], value: k, href: `/admin/documents/templates?kind=${k}` }))} />
      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="p-6">
          <CardHeader title={DOC_KINDS[kind]} subtitle="Use {{field}} placeholders from the list on the right" />
          <form action={saveTemplate.bind(null, kind)} className="mt-4 space-y-4">
            {kind !== "id_card" && <FormField label="Wording" name="body"><Textarea id="body" name="body" rows={8} defaultValue={t?.body ?? ""} /></FormField>}
            {kind === "id_card" && <><input type="hidden" name="body" value="" /><FormField label="Brand colour" name="color"><Input id="color" name="color" type="color" defaultValue={(t?.settings?.color as string) ?? "#0d5f59"} className="w-24" /></FormField></>}
            <FormField label="Signatories" name="signatories" hint="comma separated"><Input id="signatories" name="signatories" defaultValue={((t?.settings?.signatories as string[]) ?? ["Principal"]).join(", ")} /></FormField>
            <SubmitButton pendingText="Saving…">Save template</SubmitButton>
          </form>
        </Card>
        <Card className="p-5">
          <CardHeader title="Available fields" />
          <ul className="mt-3 flex flex-wrap gap-2">{FIELDS.map((f) => <li key={f}><code className="rounded-8 bg-canvas px-2 py-1 text-[11px]">{`{{${f}}}`}</code></li>)}</ul>
        </Card>
      </div>
    </>
  );
}
