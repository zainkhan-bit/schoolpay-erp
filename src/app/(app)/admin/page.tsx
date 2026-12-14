import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Bars } from "@/components/ui/bars";
import { ArrowLink, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { Ring } from "@/components/ui/ring";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { requireSchoolUser } from "@/lib/auth";
import { greeting, hm, longDate, num, pkr, time } from "@/lib/format";
import { attendanceHealth } from "@/lib/attendance-core";
import { getSetting } from "@/lib/settings";
import { getCommandCenter } from "@/lib/queries/admin";
import { assignCover, sendFeeReminders } from "./actions";

export const metadata: Metadata = { title: "Command center · School Pay" };

export default async function AdminCommandCenter({ searchParams }: PageProps<"/admin">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const { timezone } = await getSetting(user.schoolId, "localization");
  const schoolDate = new Date().toLocaleDateString("en-CA", { timeZone: timezone });
  const { k, trend, schedule, uncovered: gaps } = await getCommandCenter(user.schoolId, schoolDate, timezone);
  const uncovered = k.school_closed ? [] : gaps;
  const students = attendanceHealth(k.students, k.marked_today, k.present_today, k.school_closed);
  const teachers = attendanceHealth(k.teachers, k.teachers_marked, k.teachers_present, k.school_closed);
  const feePct = k.billed ? (k.collected / k.billed) * 100 : 0;
  const outstandingMonth = k.billed - k.collected;
  const priorityItems = [
    { count: uncovered.length, title: "Teaching cover required", meta: "Academic lead · before next period", action: "Arrange cover", href: "/cover" },
    { count: k.overdue_accounts, title: "Overdue fee accounts", meta: "Accounts office · due today", action: "Review balances", href: "/accountant/invoices?status=overdue" },
    { count: k.admissions_pending, title: "Admission applications", meta: `Admissions · ${k.admissions_ready} ready for approval`, action: "Review applications", href: "/admin/admissions" },
    { count: k.leave_pending, title: "Leave requests", meta: "HR · awaiting decision", action: "Review leave", href: "/hr/leave" },
  ];
  const priorityTotal = priorityItems.reduce((s, p) => s + p.count, 0);
  const attention = [
    k.billed > 0 && feePct < 85,
    (teachers.score !== null && teachers.score < 95) || uncovered.length > 0,
    students.score !== null && students.score < 90,
  ].filter(Boolean).length;
  const indicators = [
    { value: students.score, weight: 35 }, { value: teachers.score, weight: 25 },
    { value: k.billed ? feePct : null, weight: 25 }, { value: Math.max(0, 100 - priorityTotal), weight: 15 },
  ].filter((indicator): indicator is { value: number; weight: number } => indicator.value !== null);
  const score = Math.round(indicators.reduce((n, i) => n + i.value * i.weight, 0) / indicators.reduce((n, i) => n + i.weight, 0));
  const firstName = user.name.split(" ")[0];

  const briefParts = [
    students.score === null ? `${students.label}.` : students.score >= 90 ? "Attendance is healthy." : "Attendance is below target.",
    feePct < 85 ? "Fee recovery needs attention" : "Fee recovery is on track",
    k.school_closed ? "." : uncovered.length ? `and ${uncovered.length} teaching period${uncovered.length === 1 ? "" : "s"} still need cover.` : "and every period is covered.",
  ];

  return (
    <>
      <PageHeader title={`${greeting()}, ${firstName}`} subtitle={`${longDate(new Date())}  ·  Updated ${time(new Date())}`} />

      {sp.reminders && <div className="mb-4"><Notice>Fee reminders sent to {String(sp.reminders)} families.</Notice></div>}

      {/* School health today */}
      <section className="rounded-16 bg-brand-dark p-6 text-paper shadow-card" aria-labelledby="health-title">
        <div className="grid gap-6 xl:grid-cols-[minmax(0,360px)_1fr]">
          <div>
            <h2 id="health-title" className="text-[22px] font-bold">School health today</h2>
            <p className="mt-2 text-[12px] text-paper/80">{briefParts.join(" ")}</p>
            <div className="mt-5 flex flex-wrap gap-3">
              <div className="flex h-12 items-center gap-2 rounded-12 bg-mint px-4 text-brand-dark">
                <span className="text-[24px] font-bold">{score}</span>
                <span className="text-[11px] font-bold">/ 100</span>
                <span className="ml-2 text-[9px] font-bold">SCORE · AVAILABLE DATA</span>
              </div>
              <div className="flex h-12 items-center gap-2 rounded-12 bg-amber-soft px-4 text-[11px] font-bold text-brand-dark">
                <span aria-hidden className="size-2 rounded-full bg-amber" />
                {attention} {attention === 1 ? "priority needs" : "priorities need"} attention
              </div>
            </div>
            <Link href="#priority" className="mt-5 inline-block text-[11px] font-bold hover:underline">Open priority inbox →</Link>
          </div>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {[
              { v: students.score ?? 0, text: students.label, label: "STUDENT ATTENDANCE", note: `${num(k.marked_today)} marked · ${num(k.present_today)} present`, color: "#7fd6b4" },
              { v: teachers.score ?? 0, text: teachers.label, label: "TEACHER AVAILABILITY", note: `${k.teachers_marked} marked · ${k.teachers_present} present`, color: "var(--color-amber)" },
              { v: feePct, text: `${Math.round(feePct)}%`, label: "FEE COLLECTION", note: `${pkr(k.collected, { compact: true })} of ${pkr(k.billed, { compact: true }).replace("PKR ", "")}`, color: "var(--color-blue)" },
              { v: Math.min(100, priorityTotal), text: String(priorityTotal), label: "PRIORITY WORK", note: `${k.overdue_accounts} overdue accounts`, color: "var(--color-coral)" },
            ].map((r) => (
              <div key={r.label} className="flex flex-col items-center text-center">
                <Ring value={r.v} color={r.color} track="rgba(255,255,255,0.16)" label={`${r.label} ${r.text}`}>
                  <span className="text-[22px] font-bold">{r.text}</span>
                </Ring>
                <p className="mt-2 text-[10px] font-bold tracking-wide">{r.label}</p>
                <p className="mt-1 text-[10px] text-paper/70">{r.note}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <div className="mt-6">
        <StatGrid>
          <StatCard live label="Students" value={num(k.students)} note={`${k.sections} sections · ${k.new_students} new this month`} />
          <StatCard live label="Teaching staff" value={num(k.teachers)} note={`${k.teachers_present} present · ${uncovered.length} periods uncovered`} />
          <StatCard live label="Outstanding fees" value={pkr(k.outstanding_all, { compact: true })} note={`${k.overdue_accounts} overdue accounts`} />
          <StatCard live label="Admissions" value={`${k.admissions_pending} pending`} note={`${k.admissions_ready} ready for principal approval`} />
        </StatGrid>
      </div>

      <div className="mt-6 grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_220px]">
        <Card id="priority" className="p-5">
          <CardHeader
            title="Priority inbox"
            subtitle={`${priorityTotal} items across four teams, ordered by urgency`}
            action={<span className="rounded-full bg-amber-soft px-3 py-1 text-[10px] font-bold text-brand-dark">● {priorityItems[0].count + priorityItems[1].count} due today</span>}
          />
          <ul className="mt-4">
            {priorityItems
              .slice()
              .sort((a, b) => b.count - a.count)
              .map((p) => (
                <li key={p.title} className="flex items-center gap-4 border-b border-line py-3 last:border-0">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-12 bg-mint text-[13px] font-bold text-brand">{p.count}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-bold text-ink">{p.title}</p>
                    <p className="text-[11px] text-muted">{p.meta}</p>
                  </div>
                  <ArrowLink href={p.href}>{p.action}</ArrowLink>
                </li>
              ))}
          </ul>
        </Card>

        <Card className="p-5">
          <CardHeader title="Fee recovery" subtitle={new Date().toLocaleDateString("en-GB", { month: "long", year: "numeric" })} action={<ArrowLink href="/accountant/cash-book">View ledger</ArrowLink>} />
          <div className="mt-4 flex items-center gap-6">
            <Ring value={feePct} size={120} stroke={14} label={`${Math.round(feePct)}% collected`}>
              <span className="text-[24px] font-bold text-ink">{Math.round(feePct)}%</span>
              <span className="text-[10px] text-muted">collected</span>
            </Ring>
            <dl className="flex flex-col gap-3 text-[11px]">
              <div>
                <dt className="flex items-center gap-2 text-muted"><span className="size-2 rounded-full bg-brand" />Collected</dt>
                <dd className="text-[15px] font-bold text-ink">{pkr(k.collected, { compact: true })}</dd>
              </div>
              <div>
                <dt className="flex items-center gap-2 text-muted"><span className="size-2 rounded-full bg-amber" />Outstanding</dt>
                <dd className="text-[15px] font-bold text-ink">{pkr(outstandingMonth, { compact: true })}</dd>
              </div>
            </dl>
          </div>
          <form action={sendFeeReminders} className="mt-4 flex items-center justify-between gap-3 rounded-12 bg-mint px-4 py-3">
            <input type="hidden" name="back" value="/admin" />
            <div>
              <p className="text-[12px] font-bold text-brand-dark">{pkr(k.past_due)} past due</p>
              <p className="text-[10px] text-muted">{k.past_due_families} families need a reminder today</p>
            </div>
            <button className="text-[11px] font-bold text-brand hover:underline" disabled={!k.past_due_families}>Send →</button>
          </form>
        </Card>

        <Card className="p-5">
          <CardHeader title="Quick actions" subtitle="Common office tasks" />
          <div className="mt-4 flex flex-col gap-2">
            <ButtonLink href="/admin/students/new" variant="secondary" className="justify-start">+ Add student</ButtonLink>
            <ButtonLink href="/admin/fees" variant="secondary" className="justify-start">+ Receive fee</ButtonLink>
            <ButtonLink href="/admin/attendance" variant="secondary" className="justify-start">+ Mark attendance</ButtonLink>
            <ButtonLink href="/admin/reports" className="justify-between">Open reports <span aria-hidden>→</span></ButtonLink>
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.8fr)]">
        <Card className="p-5">
          <CardHeader title="Campus schedule" subtitle="Today" action={<ArrowLink href="/calendar">Full calendar</ArrowLink>} />
          <ul className="mt-3">
            {schedule.length === 0 && <li className="py-6 text-[12px] text-muted">Nothing scheduled today.</li>}
            {schedule.map((e) => (
              <li key={e.id} className="grid grid-cols-[56px_1fr_auto] items-center gap-3 border-b border-line py-[9px] last:border-0">
                <span className="text-[12px] font-bold text-brand">{hm(e.starts_at)}</span>
                <span className="text-[12px] font-bold text-ink">{e.title}</span>
                <span className="text-[10px] text-muted">{e.owner}</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="p-5">
          <CardHeader title="Attendance trend" subtitle="Last five school days" action={<ArrowLink href="/admin/attendance">Attendance report</ArrowLink>} />
          <div className="mt-3">
            <Bars
              data={trend.map((t) => ({ label: new Date(t.on_date).toLocaleDateString("en-GB", { weekday: "short", timeZone: "Asia/Karachi" }), value: t.pct }))}
              format={(v) => (Number.isInteger(v) ? String(v) : v.toFixed(1))}
            />
          </div>
          <p className="mt-2 text-[11px] font-bold text-coral-ink">{num(k.absent_today)} students absent today</p>
        </Card>

        <Card className="p-5">
          <CardHeader title="Teacher coverage" subtitle={`${k.teachers_present} / ${k.teachers} present`} action={<ArrowLink href="/cover">Manage cover</ArrowLink>} />
          <div className="mt-3 rounded-12 bg-mint px-4 py-3">
            <p className="text-[12px] font-bold text-brand-dark">
              {uncovered.length ? `${uncovered.length} period${uncovered.length === 1 ? "" : "s"} need cover` : "All periods covered"}
            </p>
            <p className="text-[10px] text-muted">{uncovered[0] ? `Next at ${uncovered[0].starts_at}` : "No absences affect teaching today"}</p>
          </div>
          <ul className="mt-2">
            {uncovered.slice(0, 3).map((u) => (
              <li key={u.slot_id} className="flex items-center gap-3 border-b border-line py-[10px] text-[11px] last:border-0">
                <span className="font-bold text-ink">{u.starts_at}</span>
                <span className="flex-1 font-bold text-ink">{u.section} · {u.subject}</span>
                <form action={assignCover}>
                  <input type="hidden" name="slot_id" value={u.slot_id} />
                  <button className="font-bold text-brand hover:underline">Assign →</button>
                </form>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
