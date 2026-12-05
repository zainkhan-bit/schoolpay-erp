import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { generateDateSheet, publishDateSheet, updateDateSheetRow } from "@/lib/actions/planning";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { date } from "@/lib/format";
import { listExams } from "@/lib/queries/exams";
import { listClasses } from "@/lib/queries/students";

export const metadata: Metadata = { title: "Exam date sheet · School Pay" };
const ERR: Record<string, string> = {
  exam_id: "Choose an exam.", starts_on: "Choose a start date.", ends_on: "The end date must be on or after the start date.", starts_at: "Enter a start time like 09:00.",
  duration: "Papers must be 30 to 240 minutes.", gap: "Rest days must be 0 to 3.", classes: "Choose at least one class.", published: "This exam's results are already published.",
  clash: "Some classes have two papers on the same day. Fix those rows before publishing.", row: "Check the date, time and room.", missing: "That exam or row was not found.",
};
type Row = { id: number; class_id: number; class_name: string; grade_level: number; subject: string; on_date: string; starts_at: string; duration_min: number; room: string; clash: boolean };

export default async function DateSheetPage({ searchParams }: PageProps<"/admin/exams/date-sheet">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const [exams, classes] = await Promise.all([listExams(user.schoolId), listClasses(user.schoolId)]);
  const exam = exams.find((e) => e.id === Number(sp.exam)) ?? exams.find((e) => e.status === "scheduled") ?? exams[0];
  const rows = exam ? await sql<Row[]>`
    select es.id, es.class_id, c.name as class_name, c.grade_level, su.name as subject, es.on_date::text, to_char(es.starts_at, 'HH24:MI') as starts_at, es.duration_min, es.room,
      count(*) over (partition by es.class_id, es.on_date) > 1 as clash
    from exam_schedule es join classes c on c.id = es.class_id join subjects su on su.id = es.subject_id
    where es.exam_id = ${exam.id} order by es.on_date, c.grade_level, su.name` : [];
  const filterClass = Number(sp.class) || 0;
  const shown = filterClass ? rows.filter((r) => r.class_id === filterClass) : rows;
  const clashes = rows.filter((r) => r.clash).length;
  const days = new Set(rows.map((r) => r.on_date)).size;
  const scheduled = new Set(rows.map((r) => r.class_id));
  const byDay = Map.groupBy(shown, (r) => r.on_date);
  const editId = Number(sp.edit);

  return (
    <>
      <PageHeader title="Exam date sheet" subtitle="Generate a paper-by-paper schedule for each class, adjust it, then publish it to students and parents."
        actions={<>{exam && <ButtonLink href={`/print/date-sheet?exam=${exam.id}&class=all`} variant="secondary" size="sm">Print date sheets</ButtonLink>}<ButtonLink href={`/admin/exams?exam=${exam?.id ?? ""}`} variant="secondary" size="sm">Exams & results</ButtonLink></>} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{sp.error === "too_short" ? `The date range has ${sp.have} exam days but a class needs ${sp.need}. Widen the range, allow Saturdays or reduce rest days.` : ERR[sp.error] ?? "Please check the form."}</Notice></div>}
      {sp.generated && <div className="mb-4"><Notice>Date sheet generated. Review it, then publish.</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>Paper updated.</Notice></div>}
      {sp.published && <div className="mb-4"><Notice>Date sheet published. {sp.published} students and parents were notified.</Notice></div>}

      <form action="/admin/exams/date-sheet" className="mb-6 flex flex-wrap items-end gap-3">
        <FormField label="Exam" name="exam"><Select id="exam" name="exam" defaultValue={String(exam?.id ?? "")}>{exams.map((e) => <option key={e.id} value={e.id}>{e.name} · {e.term}</option>)}</Select></FormField>
        <FormField label="Class" name="class"><Select id="class" name="class" defaultValue={String(filterClass)}><option value="0">All classes</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></FormField>
        <button className="h-[44px] rounded-12 border border-line px-4 text-[12px] font-bold text-ink hover:bg-canvas">Show</button>
      </form>

      <StatGrid>
        <StatCard label="Papers" value={rows.length} note={`${scheduled.size} classes scheduled`} />
        <StatCard label="Exam days" value={days} note={exam ? `${date(exam.starts_on)} – ${date(exam.ends_on)}` : "—"} tone="blue" />
        <StatCard label="Clashes" value={clashes} note={clashes ? "Two papers on one day" : "No clashes"} tone={clashes ? "coral" : "brand"} />
        <StatCard label="Exam status" value={exam ? <StatusBadge status={exam.status} /> : "—"} note={exam?.name ?? "No exam"} tone="amber" />
      </StatGrid>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="p-6">
          <CardHeader title="Schedule" subtitle={rows.length ? "Grouped by day. Click edit to change a paper's date, time or room." : "Nothing scheduled yet. Generate a date sheet on the right."} />
          <div className="mt-4 space-y-5">
            {[...byDay.entries()].map(([day, papers]) => (
              <section key={day}>
                <h3 className="mb-2 text-[12px] font-bold text-ink">{date(day)}</h3>
                <ul className="divide-y divide-line rounded-12 border border-line">
                  {papers.map((r) => (
                    <li key={r.id} className="px-4 py-3 text-[12px]">
                      {editId === r.id ? (
                        <form action={updateDateSheetRow.bind(null, r.id)} className="flex flex-wrap items-end gap-2">
                          <span className="w-full font-bold">{r.class_name} · {r.subject}</span>
                          <Input aria-label="Date" name="on_date" type="date" defaultValue={r.on_date} className="w-40" required />
                          <Input aria-label="Start time" name="starts_at" type="time" defaultValue={r.starts_at} className="w-28" required />
                          <Input aria-label="Room" name="room" defaultValue={r.room} className="w-32" />
                          <SubmitButton size="sm">Save</SubmitButton>
                          <ButtonLink href={`/admin/exams/date-sheet?exam=${exam?.id}`} variant="ghost" size="sm">Cancel</ButtonLink>
                        </form>
                      ) : (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span><span className="font-bold">{r.class_name}</span> · {r.subject}</span>
                          <span className="flex items-center gap-3 text-muted">
                            {r.starts_at} · {r.duration_min} min · {r.room || "No room"}
                            {r.clash && <Badge tone="coral">Clash</Badge>}
                            <Link href={`/admin/exams/date-sheet?exam=${exam?.id}&edit=${r.id}`} className="text-[11px] font-bold text-brand hover:underline">Edit</Link>
                          </span>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          {exam && rows.length > 0 && (
            <form action={publishDateSheet.bind(null, exam.id)} className="mt-6 flex items-center gap-3">
              <Button type="submit" disabled={clashes > 0}>Publish date sheet</Button>
              <span className="text-[11px] text-muted">{clashes ? "Resolve clashes first." : "Students and parents of scheduled classes are notified."}</span>
            </form>
          )}
        </Card>
        {exam && (
          <Card className="h-fit p-6">
            <CardHeader title="Generate date sheet" subtitle="One paper per day for each class, skipping Sundays" />
            <form action={generateDateSheet} className="mt-4 space-y-3">
              <input type="hidden" name="exam_id" value={exam.id} />
              <FormField label="First exam day" name="starts_on"><Input id="starts_on" name="starts_on" type="date" defaultValue={exam.starts_on} required /></FormField>
              <FormField label="Last exam day" name="ends_on"><Input id="ends_on" name="ends_on" type="date" defaultValue={exam.ends_on} required /></FormField>
              <div className="grid grid-cols-2 gap-3">
                <FormField label="Start time" name="starts_at"><Input id="starts_at" name="starts_at" type="time" defaultValue="09:00" required /></FormField>
                <FormField label="Minutes" name="duration"><Input id="duration" name="duration" type="number" min={30} max={240} defaultValue={120} required /></FormField>
              </div>
              <FormField label="Rest days between papers" name="gap"><Select id="gap" name="gap" defaultValue="0"><option value="0">None</option><option value="1">1 day</option><option value="2">2 days</option><option value="3">3 days</option></Select></FormField>
              <label className="flex items-center gap-2 text-[12px]"><input type="checkbox" name="saturday" /> Allow Saturday papers</label>
              <fieldset>
                <legend className="mb-2 text-[12px] font-bold text-ink">Classes</legend>
                <div className="grid grid-cols-2 gap-1">
                  {classes.map((c) => <label key={c.id} className="flex items-center gap-2 text-[12px]"><input type="checkbox" name="classes" value={c.id} defaultChecked={scheduled.size ? scheduled.has(c.id) : c.grade_level >= 6} /> {c.name}</label>)}
                </div>
              </fieldset>
              <SubmitButton>Generate</SubmitButton>
              <p className="text-[11px] text-muted">Regenerating replaces the papers of the selected classes.</p>
            </form>
          </Card>
        )}
      </div>
    </>
  );
}
