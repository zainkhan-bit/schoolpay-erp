import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input, Notice } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getGrant } from "../grant";
import { FilterForm } from "@/components/ui/filter-form";

export const metadata: Metadata = { title: "Campus students · School Pay" };

export default async function CoordinatorStudents({ searchParams }: PageProps<"/coordinator/students">) {
  const user = await requireSchoolUser(["coordinator"]);
  const sp = await searchParams;
  const g = await getGrant(user.id);
  if (!g.students) return (<><PageHeader title="Campus students" /><Notice tone="amber">You don&apos;t have access to student records. Ask the school admin to grant it.</Notice></>);
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const rows = await sql<{ id: number; admission_no: string; full_name: string; label: string | null; guardian: string | null; phone: string | null; status: string; today: string | null }[]>`
    select s.id, s.admission_no, s.full_name, c.name || se.name as label, gu.name as guardian, gu.phone, s.status,
      (select a.status from attendance a where a.student_id = s.id and a.on_date = current_date) as today
    from students s left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id left join guardians gu on gu.id = s.guardian_id
    where s.school_id = ${user.schoolId} and s.status = 'active' ${g.campus_id ? sql`and s.campus_id = ${g.campus_id}` : sql``}
      ${q ? sql`and (s.full_name ilike ${"%" + q + "%"} or s.admission_no ilike ${"%" + q + "%"})` : sql``}
    order by c.grade_level, se.name, s.roll_no limit 200`;
  return (
    <>
      <PageHeader title="Campus students" subtitle={`${g.campus ?? "All campuses"} · read-only view of active students`} />
      <Card className="p-6">
        <FilterForm action="/coordinator/students" className="mb-4 flex gap-2"><Input name="q" aria-label="Search students" placeholder="Search by name or admission number" defaultValue={q} className="max-w-sm" /><button className="h-[42px] rounded-12 border border-line px-4 text-[12px] font-bold hover:bg-canvas">Search</button></FilterForm>
        <DataTable rows={rows} rowKey={(r) => r.id} empty="No students match." columns={[
          { key: "a", header: "Adm. no", cell: (r) => <span className="font-mono">{r.admission_no}</span> },
          { key: "n", header: "Student", cell: (r) => <span className="font-bold">{r.full_name}</span> },
          { key: "c", header: "Class", cell: (r) => r.label ?? "—" },
          { key: "g", header: "Guardian", cell: (r) => <span>{r.guardian ?? "—"}<br /><span className="text-[11px] text-muted">{r.phone}</span></span> },
          { key: "t", header: "Today", cell: (r) => r.today ? <StatusBadge status={r.today} /> : <span className="text-muted">Not marked</span> },
        ]} />
      </Card>
    </>
  );
}
