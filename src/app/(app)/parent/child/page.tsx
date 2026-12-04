import type { Metadata } from "next";
import Link from "next/link";
import { ChildSwitcher, SimpleTable } from "@/components/features/family-page";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { ArrowLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, FieldGrid } from "@/components/ui/field";
import { StatCard } from "@/components/ui/stat";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { date, pkr, titleCase, todayISO } from "@/lib/format";
import { attendanceSummary, childResults, childrenSnapshot, resolveChild } from "@/lib/queries/family";
import { DAY_NAMES, getSectionWeek } from "@/lib/queries/timetable";

export const metadata: Metadata = { title: "Child overview · School Pay" };

export default async function ChildOverview({ searchParams }: PageProps<"/parent/child">) {
  const user = await requireSchoolUser(["parent"]);
  const { children, child } = await resolveChild(user, (await searchParams).child);
  const today = todayISO();
  const dow = new Date(today + "T12:00:00").getDay();
  const [[info], att, results, [snap], week, homework, docs] = await Promise.all([
    sql<{ dob: string | null; gender: string | null; blood_group: string | null; teacher: string | null; teacher_user: number | null; admitted_on: string | null; route: string | null; stop: string | null }[]>`
      select s.date_of_birth::text as dob, s.gender, s.blood_group, e.name as teacher, e.user_id as teacher_user, s.joined_on::text as admitted_on,
        r.name as route, rs.name as stop
      from students s left join sections se on se.id = s.section_id left join employees e on e.id = se.class_teacher_id
      left join transport_assignments ta on ta.student_id = s.id left join routes r on r.id = ta.route_id left join route_stops rs on rs.id = ta.stop_id
      where s.id = ${child.id} limit 1`,
    attendanceSummary(child.id),
    childResults(child.id, child.section_id, user.schoolId),
    childrenSnapshot([child.id]),
    child.section_id ? getSectionWeek(user.schoolId, child.section_id) : Promise.resolve([]),
    sql<{ id: number; title: string; subject: string; due_on: string; status: string | null; points: number | null; max_points: number }[]>`
      select h.id, h.title, su.name as subject, h.due_on::text, hs.status, hs.points, h.max_points from homework h join subjects su on su.id = h.subject_id
      left join homework_submissions hs on hs.homework_id = h.id and hs.student_id = ${child.id}
      where h.section_id = ${child.section_id ?? 0} order by h.due_on desc limit 6`,
    sql<{ serial_no: string; title: string; kind: string; issued_at: string }[]>`select serial_no, title, kind, issued_at from documents where student_id = ${child.id} and status = 'issued' order by issued_at desc limit 5`,
  ]);
  const todays = week.filter((s) => s.day === dow).sort((a, b) => a.period - b.period);

  return (
    <>
      <PageHeader title={child.full_name} subtitle={`${child.class_label} · Admission ${child.admission_no}${child.roll_no ? ` · Roll ${child.roll_no}` : ""}`} />
      <ChildSwitcher kids={children} current={child.id} base="/parent/child" />
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Attendance this year" value={att.rate === null ? "—" : `${att.rate.toFixed(1)}%`} note={`${att.absent} absent · ${att.late} late`} tone={att.rate !== null && att.rate < 85 ? "coral" : "brand"} />
        <StatCard label="Latest average" value={results?.avg == null ? "—" : `${results.avg.toFixed(1)}%`} note={results?.exam.name ?? "No published results"} tone="blue" />
        <StatCard label="Class position" value={results?.rank ? `${results.rank} / ${results.classSize}` : "—"} note="Latest published exam" />
        <StatCard label="Fees outstanding" value={pkr(snap?.due ?? 0)} note={snap?.overdue ? `${snap.overdue} overdue invoice(s)` : "Up to date"} tone={snap?.due ? "amber" : "brand"} />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-6">
          <Card className="p-6">
            <CardHeader title="Today’s lessons" subtitle={DAY_NAMES[dow] || "Sunday"} />
            <div className="mt-4">
              <SimpleTable head={["Time", "Subject", "Teacher", "Room"]} empty="No lessons today." rows={todays.map((s) => [`${s.starts_at}–${s.ends_at}`, <span key="s" className="font-bold text-ink">{s.subject}</span>, s.teacher ?? "—", s.room ?? "—"])} />
            </div>
          </Card>
          <Card className="p-6">
            <CardHeader title="Homework" subtitle="Latest assignments for the class" />
            <div className="mt-4">
              <SimpleTable head={["Assignment", "Subject", "Due", "Status"]} empty="No homework set yet." rows={homework.map((h) => [
                <span key="t" className="font-bold text-ink">{h.title}</span>, h.subject, date(h.due_on + "T12:00:00"),
                h.status ? <StatusBadge key="s" status={h.status} label={h.points != null ? `${titleCase(h.status)} · ${h.points}/${h.max_points}` : undefined} /> : h.due_on < today ? <Badge key="s" tone="coral">Missing</Badge> : <Badge key="s" tone="gray">Not submitted</Badge>,
              ])} />
            </div>
          </Card>
        </div>
        <div className="space-y-6">
          <Card className="p-6">
            <CardHeader title="Profile" />
            <div className="mt-4"><FieldGrid>
              <Field label="Class teacher" value={info.teacher ?? "—"} />
              <Field label="Date of birth" value={info.dob ? date(info.dob + "T12:00:00") : "—"} />
              <Field label="Blood group" value={info.blood_group ?? "—"} />
              <Field label="Admitted" value={info.admitted_on ? date(info.admitted_on + "T12:00:00") : "—"} />
              <Field label="Transport" value={info.route ? `${info.route} · ${info.stop ?? ""}` : "Not using school transport"} />
            </FieldGrid></div>
            {info.teacher_user && <p className="mt-4"><ArrowLink href={`/inbox?with=${info.teacher_user}`}>Message {info.teacher?.split(" ")[0]}</ArrowLink></p>}
          </Card>
          <Card className="p-6">
            <CardHeader title="Documents" subtitle="Issued and verifiable" />
            <ul className="mt-3 divide-y divide-line text-[13px]">
              {docs.length === 0 && <li className="py-2 text-muted">No documents issued yet.</li>}
              {docs.map((d) => <li key={d.serial_no} className="flex items-center justify-between py-2"><Link className="font-bold text-ink hover:text-brand" href={`/documents/${d.serial_no}`}>{d.title}</Link><span className="text-[11px] text-muted">{date(d.issued_at)}</span></li>)}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
