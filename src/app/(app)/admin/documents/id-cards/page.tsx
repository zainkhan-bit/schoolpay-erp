import type { Metadata } from "next";
import { BuilderLayout, StudentPicker } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getTemplate } from "@/lib/documents";
import { date, initials } from "@/lib/format";
import { findStudentByAdmission, studentOptions } from "@/lib/queries/documents";
import { listSectionsWithClass } from "@/lib/queries/students";
import { generateIdCards } from "../actions";

export const metadata: Metadata = { title: "ID card designer · School Pay" };
const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function IdCardDesigner({ searchParams }: PageProps<"/admin/documents/id-cards">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const [students, sections, tpl, [school]] = await Promise.all([studentOptions(user.schoolId), listSectionsWithClass(user.schoolId), getTemplate(user.schoolId, "id_card"), sql<{ name: string }[]>`select name from schools where id = ${user.schoolId}`]);
  const layout = str(sp.layout) || "landscape";
  const expiry = str(sp.expiry) || `${new Date().getFullYear() + 1}-07-31`;
  const sectionId = Number(str(sp.section_id)) || 0;
  const s = str(sp.student) ? await findStudentByAdmission(user.schoolId, str(sp.student)) : undefined;
  const count = sectionId ? (await sql<{ n: number }[]>`select count(*)::int n from students where section_id = ${sectionId} and status = 'active'`)[0].n : s ? 1 : 0;
  const color = (tpl?.settings?.color as string) ?? "#0d5f59";
  const name = s?.full_name ?? "Ayesha Malik";
  return (
    <>
      <PageHeader title="ID card designer" subtitle="Generate verifiable student ID cards, one at a time or for a whole section" />
      {sp.error && <div className="mb-4"><Notice tone="coral">Choose a student or a section.</Notice></div>}
      <form action={generateIdCards}>
        <BuilderLayout
          summary={[["Card type", "Student"], ["Template", layout === "portrait" ? "Portrait" : "Landscape"], ["Name", sectionId ? `${count} students` : s?.full_name ?? "—"], ["ID number", s?.admission_no ?? "—"], ["Expiry", date(expiry)]]}
          steps={[{ label: "Photo crop", done: true }, { label: "QR verification", done: true }, { label: "Print layout", done: !!layout }, { label: "Bulk selection", done: !!sectionId }]}
          actions={<><ButtonLink href="/admin/documents" variant="secondary">Cancel</ButtonLink><Button type="submit" formAction="/admin/documents/id-cards" formMethod="get" variant="secondary">Preview</Button><Button type="submit">Generate {count > 1 ? `${count} ID cards` : "ID card"}</Button></>}
          preview={
            <Card className="p-6">
              <CardHeader title="Preview" subtitle="Brand colour comes from the template library" />
              <div className={`mx-auto mt-4 overflow-hidden rounded-16 border border-line bg-paper shadow-card ${layout === "portrait" ? "w-[240px]" : "w-[360px]"}`}>
                <div className="px-4 py-3 text-paper" style={{ background: color }}><p className="text-[14px] font-bold">{school.name}</p><p className="text-[10px] opacity-80">Student identity card</p></div>
                <div className={`flex gap-4 p-4 ${layout === "portrait" ? "flex-col items-center text-center" : ""}`}>
                  <div className="flex h-24 w-20 shrink-0 items-center justify-center rounded-12 bg-mint text-[22px] font-bold text-brand">{initials(name)}</div>
                  <div className="text-[11px]"><p className="text-[14px] font-bold text-ink">{name}</p><p className="text-muted">{s?.admission_no ?? "ADM-0000"} · {s?.label ?? "Grade"}</p><p className="mt-2 text-muted">Valid to {date(expiry)}</p></div>
                </div>
              </div>
            </Card>
          }
        >
          <Card className="p-6">
            <CardHeader title="Card details" subtitle="Pick one student, or a section for bulk printing" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Student" name="student"><StudentPicker students={students} defaultValue={str(sp.student)} /></FormField>
              <FormField label="Or whole section" name="section_id"><Select id="section_id" name="section_id" defaultValue={sectionId || ""}><option value="">One student</option>{sections.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Select></FormField>
              <FormField label="Template" name="layout"><Select id="layout" name="layout" defaultValue={layout}><option value="landscape">Landscape</option><option value="portrait">Portrait</option></Select></FormField>
              <FormField label="Expiry" name="expiry"><Input id="expiry" name="expiry" type="date" defaultValue={expiry} /></FormField>
            </div>
          </Card>
        </BuilderLayout>
      </form>
    </>
  );
}
