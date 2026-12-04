import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { ActionList, RecordList, RecordRow } from "@/components/ui/list";
import { Ring } from "@/components/ui/ring";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { requireSchoolUser } from "@/lib/auth";
import { num } from "@/lib/format";
import { getAcademicsOverview } from "@/lib/queries/academics";
import { createClassSection, createSubject } from "./actions";

export const metadata: Metadata = { title: "Academic structure · School Pay" };
const DAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default async function AcademicsPage({ searchParams }: PageProps<"/admin/academics">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const { k, conflicts, sections } = await getAcademicsOverview(user.schoolId);
  const allocated = k.allocations ? ((k.allocations - k.unallocated) / k.allocations) * 100 : 100;
  const noTeacher = sections.filter((s) => !s.class_teacher).length;
  const errors: Record<string, string> = {
    class: "Check the grade, section letter, room and capacity.",
    exists: "That section already exists.",
    subject: "Give the subject a name and a short code.",
  };

  return (
    <>
      <PageHeader
        title="Academic structure"
        subtitle="Classes, sections, subjects and teacher allocation"
        actions={<ButtonLink href="/admin/timetable" size="sm">Open timetable builder</ButtonLink>}
      />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{errors[sp.error] ?? "Something went wrong."}</Notice></div>}
      {sp.subject && <div className="mb-4"><Notice>Subject added.</Notice></div>}

      <StatGrid>
        <StatCard label="Classes" value={num(k.classes)} note={`${num(k.sections)} sections in total`} />
        <StatCard label="Sections" value={num(k.sections)} note={`Average ${k.avg_students ?? 0} students`} tone="blue" />
        <StatCard label="Subjects" value={num(k.subjects)} note={`${k.core} core subjects`} tone="amber" />
        <StatCard label="Conflicts" value={num(conflicts.length)} note={conflicts.length ? "Timetable clashes to fix" : "No clashes found"} tone={conflicts.length ? "coral" : "brand"} />
      </StatGrid>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-6">
          <Card className="p-5">
            <CardHeader title="Class structure" subtitle="Every section with its room, class teacher and subject allocation" />
            <RecordList head={["Section", "Detail", "Status", "Action"]}>
              {sections.map((s) => {
                const full = s.students >= s.capacity;
                const status = !s.class_teacher ? <Badge tone="amber">No teacher</Badge> : s.unallocated ? <Badge tone="amber">{s.unallocated} unallocated</Badge> : full ? <Badge tone="coral">Full</Badge> : <Badge>Ready</Badge>;
                return (
                  <RecordRow
                    key={s.id}
                    item={s.label}
                    detail={`${s.students}/${s.capacity} students · Room ${s.room || "TBC"} · ${s.class_teacher ?? "No class teacher"}`}
                    status={status}
                    action={<Link className="text-[11px] font-bold text-brand hover:underline" href={`/admin/academics/sections/${s.id}`}>Manage →</Link>}
                  />
                );
              })}
            </RecordList>
          </Card>

          {conflicts.length > 0 && (
            <Card className="p-5">
              <CardHeader title="Timetable conflicts" subtitle="A teacher or room booked twice in the same period" action={<ButtonLink href="/admin/timetable" size="sm" variant="secondary">Resolve</ButtonLink>} />
              <RecordList head={["Clash", "Sections", "When", "Action"]}>
                {conflicts.map((c, i) => (
                  <RecordRow key={i} item={`${c.kind === "teacher" ? "Teacher" : "Room"}: ${c.who}`} detail={c.sections} status={`${DAYS[c.day]} P${c.period}`} action={<Link className="text-[11px] font-bold text-brand" href={`/admin/timetable?day=${c.day}`}>Open →</Link>} />
                ))}
              </RecordList>
            </Card>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            <Card id="new-section" className="p-5">
              <CardHeader title="Create class or section" subtitle="New grades are created automatically" />
              <form action={createClassSection} className="mt-4 grid grid-cols-2 gap-3">
                <FormField label="Grade" name="grade"><Select id="grade" name="grade" defaultValue="1">{Array.from({ length: 13 }, (_, g) => <option key={g} value={g}>{g === 0 ? "Nursery" : `Grade ${g}`}</option>)}</Select></FormField>
                <FormField label="Section" name="section"><Input id="section" name="section" placeholder="D" maxLength={2} required /></FormField>
                <FormField label="Room" name="room"><Input id="room" name="room" placeholder="B-204" /></FormField>
                <FormField label="Capacity" name="capacity"><Input id="capacity" name="capacity" type="number" defaultValue={35} min={5} max={80} /></FormField>
                <div className="col-span-2"><SubmitButton pendingText="Creating…">Create section</SubmitButton></div>
              </form>
            </Card>
            <Card id="subjects" className="p-5">
              <CardHeader title="Manage subjects" subtitle="Difficulty is used by the timetable builder" />
              <form action={createSubject} className="mt-4 grid grid-cols-2 gap-3">
                <FormField label="Subject name" name="name" className="col-span-2"><Input id="name" name="name" placeholder="Robotics" required /></FormField>
                <FormField label="Code" name="code"><Input id="code" name="code" placeholder="ROB" maxLength={6} required /></FormField>
                <FormField label="Difficulty" name="difficulty"><Select id="difficulty" name="difficulty" defaultValue="medium"><option value="light">Light</option><option value="medium">Medium</option><option value="heavy">Heavy (core)</option></Select></FormField>
                <div className="col-span-2"><SubmitButton pendingText="Adding…">Add subject</SubmitButton></div>
              </form>
            </Card>
          </div>
        </div>

        <div className="space-y-6">
          <Card className="p-5">
            <CardHeader title="Teacher allocation" subtitle="Subject periods with a teacher assigned" />
            <div className="mt-4 flex items-center gap-5">
              <Ring value={allocated} size={104}><span className="text-[20px] font-bold text-ink">{Math.round(allocated)}%</span></Ring>
              <ul className="space-y-2 text-[12px] text-muted">
                <li><b className="text-ink">{num(k.allocations - k.unallocated)}</b> of {num(k.allocations)} allocated</li>
                <li><b className="text-ink">{k.unallocated}</b> subjects need a teacher</li>
                <li><b className="text-ink">{noTeacher}</b> sections without class teacher</li>
              </ul>
            </div>
          </Card>
          <Card className="p-5">
            <CardHeader title="Quick actions" />
            <ActionList
              items={[
                { label: "Create class or section", href: "#new-section" },
                { label: "Assign class teacher", href: sections.find((s) => !s.class_teacher) ? `/admin/academics/sections/${sections.find((s) => !s.class_teacher)!.id}` : `/admin/academics/sections/${sections[0]?.id}` },
                { label: "Manage subjects", href: "#subjects" },
                { label: "Promote students", href: `/admin/academics/sections/${sections[0]?.id}#promote` },
                { label: "Open timetable builder", href: "/admin/timetable" },
              ]}
            />
          </Card>
        </div>
      </div>
    </>
  );
}
