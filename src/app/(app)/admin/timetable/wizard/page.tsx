import type { Metadata } from "next";
import Link from "next/link";
import { BuilderLayout } from "@/components/features/builder";
import { TimetableGrid } from "@/components/features/timetable-grid";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { DataTable } from "@/components/ui/table";
import { generateSectionTimetable, saveTimetableConfig } from "@/lib/actions/planning";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getTimetableConfig, periodTimes } from "@/lib/queries/planning";
import { listSectionsWithClass } from "@/lib/queries/students";
import { getSectionWeek } from "@/lib/queries/timetable";

export const metadata: Metadata = { title: "Timetable setup wizard · School Pay" };
const STEPS = ["School week", "Periods & breaks", "Teacher load", "Generate"];
const ERR: Record<string, string> = {
  days: "Choose 5 or 6 school days.", periods: "Use between 5 and 9 periods a day.", start: "Enter a start time like 08:00.",
  length: "Periods must be 30 to 60 minutes.", break_after: "The break must come before the last period.", break_minutes: "Breaks must be 10 to 45 minutes.",
  max_per_day: "Teachers can take 3 to 9 periods a day.", section: "Choose a section.", too_many: "This section has more weekly periods than the week holds. Reduce the allocation first.",
};

export default async function WizardPage({ searchParams }: PageProps<"/admin/timetable/wizard">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const step = Math.min(4, Math.max(1, Number(sp.step) || 1));
  const cfg = await getTimetableConfig(user.schoolId);
  const times = periodTimes(cfg);
  const sections = await listSectionsWithClass(user.schoolId);
  const sectionId = Number(sp.section) || sections[0]?.id;
  const loads = step === 3 ? await sql<{ id: number; name: string; weekly: number; busiest: number }[]>`
    select e.id, e.name, count(ts.id)::int as weekly, coalesce(max(d.n), 0)::int as busiest
    from employees e left join timetable_slots ts on ts.teacher_id = e.id
    left join lateral (select count(*)::int as n from timetable_slots t2 where t2.teacher_id = e.id group by t2.day_of_week order by 1 desc limit 1) d on true
    where e.school_id = ${user.schoolId} and e.status <> 'resigned' and (e.designation ilike '%teacher%' or e.designation ilike 'head of%')
    group by e.id, e.name order by weekly desc` : [];
  const lessons = step === 4 ? await sql<{ subject: string; teacher: string | null; periods: number; difficulty: string }[]>`
    select su.name as subject, e.name as teacher, ss.periods_per_week as periods, su.difficulty from section_subjects ss join subjects su on su.id = ss.subject_id
    left join employees e on e.id = ss.teacher_id where ss.section_id = ${sectionId} order by su.name` : [];
  const week = step === 4 && sectionId ? await getSectionWeek(user.schoolId, sectionId) : [];
  const total = lessons.reduce((a, l) => a + l.periods, 0);
  const hidden = (skip: string[]) => Object.entries({ days: cfg.days, periods: cfg.periods, start: cfg.start, length: cfg.length, break_after: cfg.breakAfter, break_minutes: cfg.breakMinutes, max_per_day: cfg.maxPerDay })
    .filter(([k]) => !skip.includes(k)).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />);

  return (
    <>
      <PageHeader title="Timetable setup wizard" subtitle="Set the school week, periods and teacher limits, then generate clash-free timetables section by section."
        actions={<ButtonLink href="/admin/timetable" variant="secondary" size="sm">Back to timetable</ButtonLink>} />
      <nav aria-label="Wizard steps" className="mb-6 flex flex-wrap gap-2">
        {STEPS.map((s, i) => (
          <Link key={s} href={`/admin/timetable/wizard?step=${i + 1}`} aria-current={step === i + 1 ? "step" : undefined}
            className={`inline-flex h-9 items-center gap-2 rounded-full border px-4 text-[12px] font-bold ${step === i + 1 ? "border-brand bg-brand text-paper" : i + 1 < step ? "border-brand text-brand" : "border-line text-muted"}`}>
            <span>{i + 1 < step ? "✓" : i + 1}</span>{s}
          </Link>
        ))}
      </nav>
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Please check the form."}{sp.error === "too_many" && ` (${sp.n} periods)`}</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>Saved. Continue with the next step.</Notice></div>}
      {sp.generated && <div className="mb-4"><Notice tone={Number(sp.unplaced) ? "amber" : "mint"}>{Number(sp.unplaced) ? `Timetable generated, but ${sp.unplaced} period(s) could not be placed without a clash. Review them in the conflicts view.` : "Timetable generated with no clashes."}</Notice></div>}

      <BuilderLayout
        summary={[["School days", cfg.days === 6 ? "Mon–Sat" : "Mon–Fri"], ["Periods a day", cfg.periods], ["Day runs", `${times[0][0]} – ${times.at(-1)?.[1]}`], ["Break", `${cfg.breakMinutes} min after period ${cfg.breakAfter}`], ["Teacher max / day", cfg.maxPerDay]]}
        steps={STEPS.map((s, i) => ({ label: s, done: i + 1 < step }))}
        actions={<>
          <ButtonLink href="/admin/timetable/allocation" variant="secondary" size="sm">Subject allocation</ButtonLink>
          <ButtonLink href="/admin/timetable/conflicts" variant="secondary" size="sm">Check conflicts</ButtonLink>
        </>}
      >
        {step === 1 && (
          <Card className="p-6">
            <CardHeader title="Step 1 · School week" subtitle="How many days the school runs and how many teaching periods each day has" />
            <form action={saveTimetableConfig} className="mt-4 grid gap-4 sm:grid-cols-2">
              <input type="hidden" name="step" value="1" />{hidden(["days", "periods"])}
              <FormField label="School days" name="days"><Select id="days" name="days" defaultValue={String(cfg.days)}><option value="5">Monday to Friday</option><option value="6">Monday to Saturday</option></Select></FormField>
              <FormField label="Teaching periods a day" name="periods"><Input id="periods" name="periods" type="number" min={5} max={9} defaultValue={cfg.periods} required /></FormField>
              <div className="sm:col-span-2"><SubmitButton>Save and continue</SubmitButton></div>
            </form>
          </Card>
        )}
        {step === 2 && (
          <Card className="p-6">
            <CardHeader title="Step 2 · Periods & breaks" subtitle="Start time, period length and where the break falls" />
            <form action={saveTimetableConfig} className="mt-4 grid gap-4 sm:grid-cols-2">
              <input type="hidden" name="step" value="2" />{hidden(["start", "length", "break_after", "break_minutes"])}
              <FormField label="First period starts" name="start"><Input id="start" name="start" type="time" defaultValue={cfg.start} required /></FormField>
              <FormField label="Period length (minutes)" name="length"><Input id="length" name="length" type="number" min={30} max={60} defaultValue={cfg.length} required /></FormField>
              <FormField label="Break after period" name="break_after"><Input id="break_after" name="break_after" type="number" min={1} max={cfg.periods - 1} defaultValue={cfg.breakAfter} required /></FormField>
              <FormField label="Break length (minutes)" name="break_minutes"><Input id="break_minutes" name="break_minutes" type="number" min={10} max={45} defaultValue={cfg.breakMinutes} required /></FormField>
              <div className="sm:col-span-2"><SubmitButton>Save and continue</SubmitButton></div>
            </form>
            <ol className="mt-6 grid gap-2 sm:grid-cols-2">
              {times.map(([s, e], i) => <li key={s} className="flex justify-between rounded-12 bg-canvas px-3 py-2 text-[12px]"><span className="font-bold">Period {i + 1}</span><span className="text-muted">{s} – {e}{i + 1 === cfg.breakAfter && ` · then ${cfg.breakMinutes} min break`}</span></li>)}
            </ol>
          </Card>
        )}
        {step === 3 && (
          <Card className="p-6">
            <CardHeader title="Step 3 · Teacher availability and load" subtitle="The generator never gives a teacher more periods in a day than this limit" />
            <form action={saveTimetableConfig} className="mt-4 flex flex-wrap items-end gap-3">
              <input type="hidden" name="step" value="3" />{hidden(["max_per_day"])}
              <FormField label="Max periods per teacher per day" name="max_per_day"><Input id="max_per_day" name="max_per_day" type="number" min={3} max={9} defaultValue={cfg.maxPerDay} required /></FormField>
              <SubmitButton>Save and continue</SubmitButton>
            </form>
            <div className="mt-6"><DataTable rows={loads} rowKey={(r) => r.id} empty="No teachers found." columns={[
              { key: "n", header: "Teacher", cell: (r) => <span className="font-bold">{r.name}</span> },
              { key: "w", header: "Periods a week", cell: (r) => r.weekly, align: "right" },
              { key: "b", header: "Busiest day", cell: (r) => r.busiest, align: "right" },
              { key: "s", header: "Status", cell: (r) => r.busiest > cfg.maxPerDay ? <Badge tone="coral">Over limit</Badge> : r.weekly === 0 ? <Badge tone="amber">Free</Badge> : <Badge tone="mint">Within limit</Badge> },
            ]} /></div>
          </Card>
        )}
        {step === 4 && (
          <Card className="p-6">
            <CardHeader title="Step 4 · Generate" subtitle="Places each subject's weekly periods, avoiding teacher and room clashes with other sections" />
            <form action="/admin/timetable/wizard" className="mt-4 flex flex-wrap items-end gap-3">
              <input type="hidden" name="step" value="4" />
              <FormField label="Section" name="section"><Select id="section" name="section" defaultValue={String(sectionId)}>{sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Select></FormField>
              <button className="h-[44px] rounded-12 border border-line px-4 text-[12px] font-bold text-ink hover:bg-canvas">Show</button>
            </form>
            <div className="mt-4"><DataTable rows={lessons} rowKey={(r) => r.subject} empty="No subjects are allocated to this section." columns={[
              { key: "s", header: "Subject", cell: (r) => <span className="font-bold">{r.subject}</span> },
              { key: "d", header: "Difficulty", cell: (r) => <Badge tone={r.difficulty === "heavy" ? "coral" : r.difficulty === "medium" ? "amber" : "blue"}>{r.difficulty}</Badge> },
              { key: "t", header: "Teacher", cell: (r) => r.teacher ?? <span className="text-coral-ink">Unassigned</span> },
              { key: "p", header: "Periods / week", cell: (r) => r.periods, align: "right" },
            ]} /></div>
            <p className="mt-3 text-[12px] text-muted">{total} of {cfg.days * cfg.periods} weekly slots used.</p>
            <form action={generateSectionTimetable} className="mt-4">
              <input type="hidden" name="section" value={sectionId} />
              <Button type="submit">Generate timetable for this section</Button>
              <p className="mt-2 text-[11px] text-muted">This replaces the section&apos;s current periods.</p>
            </form>
          </Card>
        )}
        {step === 4 && week.length > 0 && <Card className="p-6"><CardHeader title="Current timetable" /><div className="mt-4"><TimetableGrid slots={week} /></div></Card>}
      </BuilderLayout>
    </>
  );
}
