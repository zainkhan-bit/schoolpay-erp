import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AssignmentList, ResponsibleDays } from "@/components/features/assignment-list";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { requireSchoolUser } from "@/lib/auth";
import { listAssignments, responsibleOn } from "@/lib/assignments";
import { addDays } from "@/lib/date-range";
import { sql } from "@/lib/db";
import { listTeachers } from "@/lib/queries/academics";
import { schoolClock } from "@/lib/school-filters";
import { updateSection } from "../../actions";

export const metadata: Metadata = { title: "Manage section · School Pay" };

export default async function SectionPage({ params, searchParams }: PageProps<"/admin/academics/sections/[id]">) {
  const user = await requireSchoolUser(["school_admin"]);
  const id = Number((await params).id);
  const sp = await searchParams;
  const { today } = await schoolClock(user.schoolId);
  const [sec] = await sql<{ id: number; label: string; room: string; capacity: number; class_id: number; class_teacher_id: number | null; whole_class: string | null; grade_level: number; students: number }[]>`
    select se.id, c.name || se.name as label, se.room, se.capacity, se.class_id, c.grade_level,
      (select a.employee_id from teacher_assignments a where a.section_id = se.id and a.kind = 'section_teacher' and assignment_covers(a, ${today}) order by a.starts_on desc, a.id desc limit 1) as class_teacher_id,
      (select e.name from teacher_assignments a join employees e on e.id = a.employee_id where a.class_id = c.id and a.kind = 'class_teacher' and a.all_sections and assignment_covers(a, ${today}) order by a.starts_on desc, a.id desc limit 1) as whole_class,
      (select count(*) from students s where s.section_id = se.id and s.status = 'active')::int as students
    from sections se join classes c on c.id = se.class_id where se.id = ${id} and c.school_id = ${user.schoolId}`;
  if (!sec) notFound();
  const [teachers, subjects, allSubjects, days, history] = await Promise.all([
    listTeachers(user.schoolId),
    sql<{ subject_id: number; name: string; code: string; teacher_id: number | null; periods_per_week: number }[]>`
      select ss.subject_id, su.name, su.code, ss.teacher_id, ss.periods_per_week from section_subjects ss join subjects su on su.id = ss.subject_id
      where ss.section_id = ${id} order by su.name`,
    sql<{ id: number; name: string }[]>`select id, name from subjects where school_id = ${user.schoolId} order by name`,
    responsibleOn(user.schoolId, today, addDays(today, 7), { sectionId: id }),
    listAssignments(user.schoolId, { today, sectionId: id, limit: 30 }),
  ]);
  const missing = allSubjects.filter((s) => !subjects.some((x) => x.subject_id === s.id));
  const save = updateSection.bind(null, id);
  // a class teacher who is no longer on the teachers’ list stays selected until someone changes it
  const current = history.find((h) => h.employee_id === sec.class_teacher_id);
  const teacherOptions = teachers.map((t) => <option key={t.id} value={t.id}>{t.name} · {t.department}</option>);

  return (
    <>
      <PageHeader
        title={`Section ${sec.label}`}
        subtitle={`${sec.students}/${sec.capacity} students · Room ${sec.room || "TBC"}`}
        actions={
          <>
            <ButtonLink href={`/admin/students?section=${id}`} variant="secondary" size="sm">Students</ButtonLink>
            <ButtonLink href={`/admin/timetable?section=${id}`} variant="secondary" size="sm">Timetable</ButtonLink>
            <ButtonLink href="/admin/academics" variant="secondary" size="sm">Back to structure</ButtonLink>
          </>
        }
      />
      {sp.saved && <div className="mb-4"><Notice>Section saved.</Notice></div>}
      {sp.created && <div className="mb-4"><Notice>Section created. Assign a class teacher and subjects below.</Notice></div>}

      <form action={save} className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="p-5">
          <CardHeader title="Subjects and teachers" subtitle="Choose the subject teacher for each subject taught in this section" />
          <ul className="mt-4 divide-y divide-line">
            {subjects.map((s) => (
              <li key={s.subject_id} className="grid items-center gap-3 py-3 sm:grid-cols-[1fr_280px]">
                <div>
                  <p className="text-[13px] font-bold text-ink">{s.name} <span className="text-[11px] text-muted">{s.code}</span></p>
                  <p className="text-[11px] text-muted">{s.periods_per_week} periods a week {s.teacher_id ? "" : "· "}{!s.teacher_id && <Badge tone="amber">No teacher</Badge>}</p>
                </div>
                <Select aria-label={`${s.name} teacher`} name={`subj_${s.subject_id}`} defaultValue={s.teacher_id ?? ""}>
                  <option value="">No teacher</option>
                  {teacherOptions}
                  <option value="remove">Remove subject from section</option>
                </Select>
              </li>
            ))}
          </ul>
          {missing.length > 0 && (
            <div className="mt-4 grid gap-3 rounded-12 bg-canvas p-4 sm:grid-cols-2">
              <FormField label="Add subject" name="add_subject"><Select id="add_subject" name="add_subject" defaultValue=""><option value="">Choose…</option>{missing.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></FormField>
              <FormField label="Subject teacher" name="add_teacher"><Select id="add_teacher" name="add_teacher" defaultValue=""><option value="">Later</option>{teacherOptions}</Select></FormField>
            </div>
          )}
        </Card>
        <div className="space-y-6">
          <Card className="p-5">
            <CardHeader title="Section details" />
            <div className="mt-4 space-y-3">
              <FormField label="Class teacher" name="class_teacher_id" hint="A change starts today.">
                <Select id="class_teacher_id" name="class_teacher_id" defaultValue={sec.class_teacher_id ?? ""}><option value="">{sec.whole_class ? `${sec.whole_class} (whole class)` : "Not assigned"}</option>{current && !teachers.some((t) => t.id === current.employee_id) && <option value={current.employee_id}>{current.teacher}</option>}{teacherOptions}</Select>
              </FormField>
              <FormField label="Room" name="room"><Input id="room" name="room" defaultValue={sec.room} /></FormField>
              <FormField label="Capacity" name="capacity"><Input id="capacity" name="capacity" type="number" min={5} max={80} defaultValue={sec.capacity} /></FormField>
              <SubmitButton pendingText="Saving…" className="w-full">Save section</SubmitButton>
            </div>
          </Card>
          <Card className="p-5">
            <CardHeader title="Responsible teacher" subtitle="The next seven days" />
            <ResponsibleDays rows={days} by="date" />
            <ButtonLink href={`/cover/assignments?kind=full_day&section=${id}&class=${sec.class_id}`} variant="secondary" className="mt-3 w-full">Assign or cover</ButtonLink>
          </Card>
          <Card className="p-5" id="promote">
            <CardHeader title="Promotion" subtitle="Decided when the final exam is published" />
            <ButtonLink href={`/admin/promotions?section=${id}`} variant="secondary" className="mt-3 w-full">Open promotions</ButtonLink>
          </Card>
        </div>
      </form>
      <Card className="mt-6 p-5">
        <CardHeader title="Teacher history" subtitle="Everyone who has been responsible for this section or covered it" />
        <div className="mt-3"><AssignmentList rows={history} today={today} caption="Teacher history" empty="No teacher has been assigned yet." /></div>
      </Card>
    </>
  );
}
