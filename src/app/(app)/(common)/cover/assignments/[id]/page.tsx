import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AssignmentList } from "@/components/features/assignment-list";
import { CoverPicker } from "@/components/features/cover-picker";
import { WeekNav } from "@/components/features/week-nav";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Notice } from "@/components/ui/form";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { DataTable } from "@/components/ui/table";
import { removeCoverTeacher } from "@/lib/actions/cover";
import { getAssignment, lessonsBetween, nice, recordedLessons, takesLessons } from "@/lib/assignments";
import { countCoverage, coverageText, KIND_LABEL, type PeriodStatus } from "@/lib/assignments-core";
import { requireCoverManager } from "@/lib/cover-access";
import { isoDow, weekBounds, weekParam } from "@/lib/cover-core";
import { addDays } from "@/lib/date-range";
import { num } from "@/lib/format";
import { loadCoverPlan, type PlanPeriod } from "@/lib/queries/cover";
import { schoolClock } from "@/lib/school-filters";

export const metadata: Metadata = { title: "Assignment coverage · School Pay" };
const ERR: Record<string, string> = { busy: "That teacher is not free in this period any more, or someone else just filled it. Check the period and pick again.", missing: "That lesson no longer needs cover." };

export default async function AssignmentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireCoverManager();
  const id = Number((await params).id);
  const a = Number.isInteger(id) && id > 0 && id < 2 ** 31 ? await getAssignment(user.schoolId, id) : null;
  if (!a) notFound();
  const sp = await searchParams;
  const { today, timezone } = await schoolClock(user.schoolId);
  const over = a.cancelled || (a.ends_on !== null && a.ends_on < today);
  const withLessons = takesLessons(a);
  const all = withLessons && !over ? (await lessonsBetween(user.schoolId, [a], today, a.ends_on!, timezone)).get(a.id) : undefined;
  const periods = all?.periods ?? [], c = countCoverage(periods);
  const open = periods.filter((p) => p.status === "open");
  // open on the first week with something to resolve
  const start = weekBounds(open[0]?.date ?? all?.days[0] ?? (a.starts_on > today || over ? a.starts_on : today))[0];
  const monday = weekParam(sp.week, start), here = `/cover/assignments/${a.id}?week=${monday}`;
  const shown = Array.from({ length: 6 }, (_, i) => addDays(monday, i)).filter((d) => d >= a.starts_on && (a.ends_on === null || d <= a.ends_on) && (!a.weekdays || a.weekdays.includes(isoDow(d))));
  const past = withLessons ? await recordedLessons(user.schoolId, a.id, monday, over ? addDays(monday, 5) : addDays(today, -1)) : [];
  // who is free is only needed on the days with a gap
  const plans = new Map(await Promise.all([...new Set(open.filter((p) => shown.includes(p.date)).map((p) => p.date))].map(async (d) => [d, new Map((await loadCoverPlan(user.schoolId, d)).periods.map((p) => [p.slotId, p]))] as const)));
  const weeks = [...open.reduce((m, p) => m.set(weekBounds(p.date)[0], (m.get(weekBounds(p.date)[0]) ?? 0) + 1), new Map<string, number>())];
  return (
    <>
      <PageHeader title={`${KIND_LABEL[a.kind]}: ${a.scope}`} subtitle={`${a.teacher}${a.replaces ? ` for ${a.replaces}` : ""} · ${nice(a.starts_on)}${a.ends_on === a.starts_on ? "" : a.ends_on ? ` to ${nice(a.ends_on)}` : " onwards"}`} actions={<ButtonLink href="/cover/assignments" variant="secondary" size="sm">All assignments</ButtonLink>} />
      <div className="mb-4 space-y-3">
        {typeof sp.error === "string" && <Notice tone="coral">{ERR[sp.error] ?? "Something went wrong."}</Notice>}
        {sp.assigned && <Notice>Teacher assigned and notified.</Notice>}
        {sp.removed && <Notice>Cover removed and the teacher told.</Notice>}
        {!withLessons ? <Notice tone="blue">This is a standing role. It says who is responsible for {a.scope}, and no lessons are booked with it.</Notice>
          : over ? <Notice tone="blue">This assignment is {a.cancelled ? "cancelled" : "over"}. The lessons taken under it stay below as history.</Notice>
          : <Notice tone={c.open ? "amber" : c.planned ? "mint" : "blue"}>{coverageText(c)}{a.starts_on < today && " Counted from today."}</Notice>}
      </div>
      {withLessons && !over && (
        <StatGrid>
          <StatCard label="Planned periods" value={num(c.planned)} note={`${num(all?.days.length ?? 0)} school days`} />
          <StatCard label={`Taken by ${a.teacher}`} value={num(c.assigned)} note="Booked, or already theirs" />
          <StatCard label="Taken by someone else" value={num(c.other)} note="Other cover" tone="blue" />
          <StatCard label="Still uncovered" value={num(c.open)} note={c.open ? "Need a teacher" : "Nothing left to do"} tone={c.open ? "coral" : "brand"} />
        </StatGrid>
      )}
      {withLessons && (
        <Card className="mt-6 p-5">
          <CardHeader title="Periods by day" subtitle="Follows the timetable, the calendar, leave and any cover booked" action={<WeekNav monday={monday} current={weekBounds(today)[0]} href={(m) => `/cover/assignments/${a.id}?week=${m}`} />} />
          {weeks.length > 0 && <p className="mt-3 text-[12px] text-muted">Uncovered periods: {weeks.slice(0, 12).map(([w, n], i) => <span key={w}>{i > 0 && ", "}<Link href={`/cover/assignments/${a.id}?week=${w}`} aria-current={w === monday ? "true" : undefined} className="font-bold text-brand underline">week of {nice(w)} ({n})</Link></span>)}{weeks.length > 12 && ` and ${weeks.length - 12} more weeks`}</p>}
          <div className="mt-4 space-y-5">
            {shown.length === 0 && <p className="text-[12px] text-muted">This assignment has no days in this week.</p>}
            {shown.map((d) => (
              <section key={d} aria-label={nice(d)}>
                <h3 className="text-[13px] font-bold text-ink">{nice(d)}</h3>
                {over || d < today ? <Recorded rows={past.filter((p) => p.date === d)} day={d} />
                  : all?.holidays.has(d) ? <p className="mt-1 text-[12px] text-muted">Holiday. No lessons.</p>
                  : <Day day={d} rows={periods.filter((p) => p.date === d)} plan={plans.get(d)} back={here} own={a.employee_id} />}
              </section>
            ))}
          </div>
        </Card>
      )}
      <Card className="mt-6 p-5">
        <CardHeader title="Record" subtitle="Who made this assignment, and how it ended" />
        <div className="mt-4"><AssignmentList rows={[a]} today={today} caption="Assignment record" empty="" /></div>
      </Card>
    </>
  );
}

function Day({ day, rows, plan, back, own }: { day: string; rows: PeriodStatus[]; plan?: Map<number, PlanPeriod>; back: string; /** the assigned teacher */ own: number }) {
  if (!rows.length) return <p className="mt-1 text-[12px] text-muted">No lessons are scheduled on this day.</p>;
  const c = countCoverage(rows);
  return (
    <>
      <p className="mt-1 text-[12px] text-muted">{c.open ? `${c.open} of ${c.planned} periods uncovered` : "Full day covered"}</p>
      <div className="mt-2"><DataTable rows={rows} rowKey={(p) => p.slot_id} caption={`Periods on ${nice(day)}`} empty="" columns={[
        { key: "p", header: "Period", cell: (p) => <b className="text-ink">P{p.period} · {p.starts_at}</b> },
        { key: "l", header: "Lesson", cell: (p) => <>{p.section}<span className="block text-muted">{p.subject}{p.regular ? ` · usually ${p.regular}` : ""}</span></> },
        { key: "s", header: "Status", cell: (p) => p.status === "open" ? <><Badge tone="coral">Uncovered</Badge><span className="mt-1 block min-w-[140px] text-muted">{p.reason}</span></> : p.status === "assigned" ? <Badge>{p.who}</Badge> : <Badge tone="blue">{p.who}{p.who === p.regular ? " (regular teacher)" : ""}</Badge> },
        { key: "a", header: "Change", cell: (p) => {
          const x = plan?.get(p.slot_id);
          if (p.status === "open") return x?.suggestions.length ? <CoverPicker day={day} p={x} back={back} /> : <span className="text-muted">Every teacher is busy in this period</span>;
          if (p.regular_id === own) return <span className="text-muted">Own lesson</span>;
          return <form action={removeCoverTeacher.bind(null, day, p.slot_id)}><input type="hidden" name="back" value={back} /><ConfirmButton title={`Remove ${p.who} from this period?`} body="The period will show as uncovered again." confirmLabel="Remove">Remove<span className="sr-only"> {p.who} from period {p.period}, {p.section}</span></ConfirmButton></form>;
        } },
      ]} /></div>
    </>
  );
}

function Recorded({ rows, day }: { rows: { period: number; section: string; subject: string; who: string }[]; day: string }) {
  if (!rows.length) return <p className="mt-1 text-[12px] text-muted">No lessons were recorded on this day.</p>;
  return <ul aria-label={`Lessons taken on ${nice(day)}`} className="mt-1 text-[12px] text-muted">{rows.map((r) => <li key={`${r.period}-${r.section}`}>P{r.period} {r.section} {r.subject}: {r.who}</li>)}</ul>;
}
