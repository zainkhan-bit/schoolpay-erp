import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { StatCard } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dayMonth, todayISO } from "@/lib/format";
import { getTeacher, myHomework, mySections } from "@/lib/queries/teacher";
import { createHomework } from "../actions";

export const metadata: Metadata = { title: "Homework · School Pay" };
const ERR: Record<string, string> = { title: "Give the assignment a title (3–120 characters).", due_on: "Choose a due date from today onwards.", max_points: "Points must be 1–100.", target: "Choose one of your classes.", instructions: "Instructions are too long." };

export default async function TeacherHomework({ searchParams }: PageProps<"/teacher/homework">) {
  const user = await requireSchoolUser(["teacher"]);
  const sp = await searchParams;
  const t = await getTeacher(user.id);
  const [list, sections] = await Promise.all([myHomework(t.employeeId), mySections(user.schoolId, t.employeeId)]);
  const today = todayISO();
  const active = list.filter((h) => h.due_on >= today);
  const [week] = await sql<{ n: number; oldest: string | null }[]>`
    select count(*) filter (where x.submitted_at > now() - interval '7 days')::int as n, min(x.submitted_at) filter (where x.status in ('submitted','late'))::text as oldest
    from homework_submissions x join homework h on h.id = x.homework_id where h.teacher_id = ${t.employeeId}`;
  const toMark = list.reduce((a, h) => a + h.to_mark, 0);
  const oldestDays = week.oldest ? Math.max(0, Math.round((Date.parse(todayISO()) - new Date(week.oldest).getTime()) / 864e5)) : 0;
  const dueToday = list.filter((h) => h.due_on === today);
  return (
    <>
      <PageHeader title="Homework & learning" subtitle="Assignments, submissions and feedback" />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Active tasks" value={active.length} note={`Across ${new Set(active.map((h) => h.section_id)).size} classes`} />
        <StatCard label="Due today" value={dueToday.length} note={dueToday.map((h) => h.section).join(" and ") || "Nothing due"} tone="amber" />
        <StatCard label="Submissions" value={week.n} note="This week" tone="blue" />
        <StatCard label="Need marking" value={toMark} note={toMark ? `Oldest: ${oldestDays} day${oldestDays === 1 ? "" : "s"}` : "All marked"} tone={toMark ? "coral" : "brand"} />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="p-6">
          <CardHeader title="Assignments" subtitle="Class, deadline and submissions" />
          {list.length === 0 ? <EmptyState title="No assignments yet" body="Create one with the form." /> : (
            <ul className="mt-4 divide-y divide-line">
              {list.map((h) => {
                const state = h.to_mark ? "Pending" : h.due_on >= today ? "Active" : "Closed";
                return (
                  <li key={h.id}><Link href={`/teacher/homework/${h.id}`} className="grid grid-cols-[1.4fr_1fr_90px_80px] items-center gap-3 py-3 text-[13px] hover:bg-canvas">
                    <span className="font-bold text-ink">{h.title}</span>
                    <span className="text-[12px] text-muted">{h.section} · {h.due_on === today ? "Due today" : dayMonth(h.due_on + "T12:00:00")} · {h.submitted}/{h.students}</span>
                    <Badge tone={state === "Pending" ? "amber" : state === "Active" ? "mint" : "gray"}>{state}</Badge>
                    <span className="text-right text-[12px] font-bold text-brand">{h.to_mark ? "Review →" : "Open →"}</span>
                  </Link></li>
                );
              })}
            </ul>
          )}
        </Card>
        <Card className="h-fit p-6" id="new">
          <CardHeader title="New assignment" subtitle="Students and parents are notified" />
          <form action={createHomework} className="mt-4 space-y-4">
            <FormField label="Class" name="target"><Select id="target" name="target">{sections.flatMap((s) => s.subjects.map((sub) => <option key={`${s.id}:${sub.id}`} value={`${s.id}:${sub.id}`}>{s.label} · {sub.name}</option>))}</Select></FormField>
            <FormField label="Title" name="title"><Input id="title" name="title" required maxLength={120} /></FormField>
            <FormField label="Instructions" name="instructions"><Textarea id="instructions" name="instructions" rows={3} maxLength={2000} /></FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Due date" name="due_on"><Input id="due_on" name="due_on" type="date" min={today} required /></FormField>
              <FormField label="Points" name="max_points"><Input id="max_points" name="max_points" type="number" min={1} max={100} defaultValue={10} /></FormField>
            </div>
            <SubmitButton className="w-full">Publish assignment</SubmitButton>
          </form>
        </Card>
      </div>
    </>
  );
}
