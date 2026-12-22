import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getGrant } from "../grant";
import { FilterBar, FilterSelect, rangeChip, rangeParams, yearOptions } from "@/components/ui/filter-bar";
import { Pager } from "@/components/ui/pager";
import { ENROLLMENT_STATUSES, listStudents, readStudentFilter, STUDENT_DATES, STUDENT_STATUSES } from "@/lib/queries/students";
import { pageParam } from "@/lib/school-filters";

export const metadata: Metadata = { title: "Campus students · School Pay" };
const PATH = "/coordinator/students";

export default async function CoordinatorStudents({ searchParams }: PageProps<"/coordinator/students">) {
  const user = await requireSchoolUser(["coordinator"]);
  const sp = await searchParams;
  const g = await getGrant(user.id);
  if (!g.students) return (<><PageHeader title="Campus students" /><Notice tone="amber">You don&apos;t have access to student records. Ask the school admin to grant it.</Notice></>);
  const { filter: f, classes, sections } = await readStudentFilter(user.schoolId, sp, { campusId: g.campus_id ?? undefined });
  const { rows, total, page, pageSize } = await listStudents(user.schoolId, f, { page: pageParam(sp), pageSize: 25 });
  const marks = await sql<{ student_id: number; status: string }[]>`select student_id, status from attendance where on_date = ${f.range.today}::date and student_id = any(${rows.map((r) => r.id)}::int[])`;
  const today = new Map(marks.map((m) => [m.student_id, m.status]));
  const { year } = f.range;
  const statuses = year ? ENROLLMENT_STATUSES : STUDENT_STATUSES;
  const params = { q: f.q, class: f.classId, section: f.sectionId, status: f.status, basis: f.basis === "admission" ? undefined : f.basis, ...rangeParams(f.range) };
  return (
    <>
      <PageHeader title="Campus students" subtitle={`${g.campus ?? "All campuses"} · read-only view of student records`} />
      <Card className="p-6">
        <FilterBar path={PATH} params={params} filter={f.range} total={total} noun={["student", "students"]} search={{ value: f.q, label: "Search", placeholder: "Search by name or admission number" }}
          chips={[
            f.q && { label: `“${f.q}”`, keys: ["q"] },
            year && { label: year.name, keys: ["year", "status"] },
            f.classId && { label: classes.find((c) => c.id === f.classId)!.name, keys: ["class", "section"] },
            f.sectionId && { label: `Section ${sections.find((x) => x.id === f.sectionId)!.label}`, keys: ["section"] },
            f.status && { label: f.status === "all" ? "Any status" : statuses.find(([k]) => k === f.status)![1], keys: ["status"] },
            rangeChip(f.range, STUDENT_DATES.find(([k]) => k === f.basis)![1]),
          ]}>
          <FilterSelect label="Academic year" name="year" value={year?.id} options={yearOptions(f.range.years, "Current records")} />
          <FilterSelect label="Class" name="class" value={f.classId} options={[["", "All classes"], ...classes.map((c) => [c.id, c.name] as const)]} />
          <FilterSelect label="Section" name="section" value={f.sectionId} options={[["", "All sections"], ...sections.filter((x) => !f.classId || x.class_id === f.classId).map((x) => [x.id, x.label] as const)]} />
          <FilterSelect label="Status" name="status" value={f.status === "active" && !year ? undefined : f.status} options={year ? [["", "Any status"], ...statuses] : [["", "Active"], ...statuses.filter(([k]) => k !== "active"), ["all", "Any status"]]} />
          <FilterSelect label="Dates refer to" name="basis" value={f.basis} options={STUDENT_DATES} />
        </FilterBar>
        <DataTable rows={rows} rowKey={(r) => r.id} empty={f.range.error ? "Fix the date range to see students." : "No students match these filters."} columns={[
          { key: "a", header: "Adm. no", cell: (r) => <span className="font-mono">{r.admission_no}</span> },
          { key: "n", header: "Student", cell: (r) => <span className="font-bold">{r.full_name}</span> },
          { key: "c", header: "Class", cell: (r) => r.class_label },
          { key: "g", header: "Guardian", cell: (r) => <span>{r.guardian_name ?? "—"}<br /><span className="text-[11px] text-muted">{r.guardian_phone}</span></span> },
          { key: "t", header: "Today", cell: (r) => today.has(r.id) ? <StatusBadge status={today.get(r.id)!} /> : <span className="text-muted">Not marked</span> },
          { key: "s", header: "Status", cell: (r) => <StatusBadge status={r.status} label={r.status === "upcoming" ? "Starts later" : undefined} /> },
        ]} />
        <Pager page={page} pageSize={pageSize} total={total} params={params} path={PATH} />
      </Card>
    </>
  );
}
