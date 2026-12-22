import type { Metadata } from "next";
import { AssignmentForm } from "@/components/features/assignment-form";
import { AssignmentList, ResponsibleDays } from "@/components/features/assignment-list";
import { PageHeader } from "@/components/shell/page-header";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { Tabs } from "@/components/ui/tabs";
import { coverageCounts, listAssignments, nice, responsibleOn, type AssignmentView } from "@/lib/assignments";
import type { Kind } from "@/lib/assignments-core";
import { requireCoverManager } from "@/lib/cover-access";
import { sql } from "@/lib/db";
import { listTeachers } from "@/lib/queries/academics";
import { idParam, listAcademicYears, oneOf, param, schoolClock } from "@/lib/school-filters";

export const metadata: Metadata = { title: "Teacher assignments · School Pay" };

const VIEWS = ["current", "upcoming", "ended"] as const;

export default async function AssignmentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireCoverManager();
  const sp = await searchParams;
  const { today } = await schoolClock(user.schoolId!);
  const [classes, sections, teachers, years] = await Promise.all([
    sql<{ id: number; name: string }[]>`select id, name from classes where school_id = ${user.schoolId} order by grade_level, name`,
    sql<{ id: number; class_id: number; label: string }[]>`select se.id, se.class_id, c.name || se.name as label from sections se join classes c on c.id = se.class_id where c.school_id = ${user.schoolId} order by c.grade_level, c.name, se.name`,
    listTeachers(user.schoolId!), listAcademicYears(user.schoolId!),
  ]);
  const view: AssignmentView = oneOf(sp, "view", VIEWS) ?? "current";
  const onRaw = param(sp, "on");
  const on = onRaw && /^\d{4}-\d{2}-\d{2}$/.test(onRaw) && !Number.isNaN(Date.parse(onRaw)) ? onRaw : today;
  const classId = classes.find((c) => c.id === idParam(sp, "class"))?.id;
  const section = sections.find((s) => s.id === idParam(sp, "section"));
  const kind: Kind = oneOf(sp, "kind", ["class_teacher", "section_teacher", "full_day", "substitute"] as const) ?? "section_teacher";
  const year = years.find((y) => y.is_current && y.ends_on >= today);
  const [rows, who] = await Promise.all([listAssignments(user.schoolId!, { today, view, classId }), responsibleOn(user.schoolId!, on, on, { classId })]);
  const coverage = view === "ended" ? new Map() : await coverageCounts(user.schoolId!, rows);
  const url = (o: Record<string, string>) => `/cover/assignments?${new URLSearchParams({ view, on, ...(classId ? { class: String(classId) } : {}), ...o })}`;
  return (
    <>
      <PageHeader title="Teacher assignments" subtitle="Who is responsible for each class and section, and who covers it" actions={<ButtonLink href="/cover" variant="secondary" size="sm">Cover for a day</ButtonLink>} />
      {param(sp, "ended") && <div className="mb-4"><Notice>{param(sp, "ended")}</Notice></div>}
      {param(sp, "failed") && <div className="mb-4"><Notice tone="coral">{param(sp, "failed")}</Notice></div>}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="p-5">
          <CardHeader title="Assign a teacher" subtitle="Clashes with the timetable are shown before anything is saved" />
          <div className="mt-4">
            <AssignmentForm classes={classes} sections={sections} teachers={teachers} today={today} yearEnd={year ? { name: year.name, ends_on: year.ends_on } : null} preset={{ kind, classId: section?.class_id ?? classId, sectionId: section?.id }} />
          </div>
        </Card>
        <Card className="h-fit p-5">
          <CardHeader title="Who is responsible" subtitle={nice(on)} />
          <form className="mt-3 grid grid-cols-2 items-end gap-3" action="/cover/assignments">
            <input type="hidden" name="view" value={view} />
            <FormField label="Day" name="on"><Input id="on" name="on" type="date" defaultValue={on} /></FormField>
            <FormField label="Class filter" name="class"><Select id="class" name="class" defaultValue={classId ?? ""}><option value="">All classes</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></FormField>
            <Button size="sm" variant="secondary" className="col-span-2">Show</Button>
          </form>
          <div className="max-h-[520px] overflow-y-auto" tabIndex={0} role="region" aria-label="Responsible teachers"><ResponsibleDays rows={who} by="section" /></div>
        </Card>
      </div>
      <Card className="mt-6 p-5">
        <CardHeader title="Assignments" subtitle="Ended assignments stay here as history" />
        <div className="my-4"><Tabs current={view} items={[{ label: "Active", value: "current", href: url({ view: "current" }) }, { label: "Upcoming", value: "upcoming", href: url({ view: "upcoming" }) }, { label: "Ended", value: "ended", href: url({ view: "ended" }) }]} /></div>
        <AssignmentList rows={rows} today={today} coverage={coverage} back={url({})} caption="Teacher assignments" empty={view === "current" ? "No active assignments." : view === "upcoming" ? "Nothing is planned ahead." : "No assignment has ended yet."} />
      </Card>
    </>
  );
}
