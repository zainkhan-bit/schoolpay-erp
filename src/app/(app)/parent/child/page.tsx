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
import { familyText } from "@/lib/family-language";
import { pkr, todayISO } from "@/lib/format";
import { attendanceSummary, childResults, childrenSnapshot, resolveChild } from "@/lib/queries/family";
import { DAY_NAMES, getSectionWeek } from "@/lib/queries/timetable";

export const metadata: Metadata = { title: "Child overview · School Pay" };

export default async function ChildOverview({ searchParams }: PageProps<"/parent/child">) {
  const user = await requireSchoolUser(["parent"]);
  const { t, date, state } = familyText(user.locale);
  const { children, child } = await resolveChild(user, (await searchParams).child);
  const today = todayISO();
  const dow = new Date(today + "T12:00:00").getDay();
  const [[info], att, results, [snap], week, homework, docs] = await Promise.all([
    sql<{ dob: string | null; gender: string | null; blood_group: string | null; teacher: string | null; teacher_user: number | null; admitted_on: string | null; route: string | null; stop: string | null }[]>`
      select s.date_of_birth::text as dob, s.gender, s.blood_group, e.name as teacher, e.user_id as teacher_user, s.joined_on::text as admitted_on,
        r.name as route, rs.name as stop
      from students s left join sections se on se.id = s.section_id left join employees e on e.id = section_teacher_on(se.id, ${today})
      left join transport_assignments ta on ta.student_id = s.id left join routes r on r.id = ta.route_id left join route_stops rs on rs.id = ta.stop_id
      where s.id = ${child.id} limit 1`,
    attendanceSummary(child.id),
    childResults(child.id, user.schoolId),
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
      <PageHeader title={child.full_name} subtitle={`${t("{class} · Admission {no}", { class: child.class_label, no: child.admission_no })}${child.roll_no ? ` · ${t("Roll {n}", { n: child.roll_no })}` : ""}`} />
      <ChildSwitcher t={t} kids={children} current={child.id} base="/parent/child" />
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label={t("Attendance this year")} value={att.rate === null ? "—" : `${att.rate.toFixed(1)}%`} note={t("{absent} absent · {late} late", { absent: att.absent, late: att.late })} tone={att.rate !== null && att.rate < 85 ? "coral" : "brand"} />
        <StatCard label={t("Latest average")} value={results?.avg == null ? "—" : `${results.avg.toFixed(1)}%`} note={results?.exam.name ?? t("No published results")} tone="blue" />
        <StatCard label={t("Class position")} value={results?.rank ? <bdi dir="ltr">{results.rank} / {results.classSize}</bdi> : "—"} note={t("Latest published exam")} />
        <StatCard label={t("Fees outstanding")} value={pkr(snap?.due ?? 0)} note={snap?.overdue ? t("Invoices overdue: {n}", { n: snap.overdue }) : t("Up to date")} tone={snap?.due ? "amber" : "brand"} />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-6">
          <Card className="p-6">
            <CardHeader title={t("Today’s lessons")} subtitle={t(DAY_NAMES[dow] || "Sunday")} />
            <div className="mt-4">
              <SimpleTable t={t} head={[t("Time"), t("Subject"), t("Teacher"), t("Room")]} empty={t("No lessons today.")} rows={todays.map((s) => [`${s.starts_at}–${s.ends_at}`, <span key="s" className="font-bold text-ink">{s.subject}</span>, s.teacher ?? "—", s.room ?? "—"])} />
            </div>
          </Card>
          <Card className="p-6">
            <CardHeader title={t("Homework")} subtitle={t("Latest assignments for the class")} />
            <div className="mt-4">
              <SimpleTable t={t} head={[t("Assignment"), t("Subject"), t("Due"), t("Status")]} empty={t("No homework set yet.")} rows={homework.map((h) => [
                <span key="t" className="font-bold text-ink">{h.title}</span>, h.subject, date(h.due_on + "T12:00:00"),
                h.status ? <StatusBadge key="s" status={h.status} label={h.points != null ? `${state(h.status)} · ${h.points}/${h.max_points}` : state(h.status)} /> : h.due_on < today ? <Badge key="s" tone="coral">{t("Missing")}</Badge> : <Badge key="s" tone="gray">{t("Not submitted")}</Badge>,
              ])} />
            </div>
          </Card>
        </div>
        <div className="space-y-6">
          <Card className="p-6">
            <CardHeader title={t("Profile")} />
            <div className="mt-4"><FieldGrid>
              <Field label={t("Class teacher")} value={info.teacher ?? "—"} />
              <Field label={t("Date of birth")} value={info.dob ? date(info.dob + "T12:00:00") : "—"} />
              <Field label={t("Blood group")} value={info.blood_group ?? "—"} />
              <Field label={t("Admitted")} value={info.admitted_on ? date(info.admitted_on + "T12:00:00") : "—"} />
              <Field label={t("Transport")} value={info.route ? `${info.route} · ${info.stop ?? ""}` : t("Not using school transport")} />
            </FieldGrid></div>
            {info.teacher_user && <p className="mt-4"><ArrowLink href={`/inbox?with=${info.teacher_user}`}>{t("Message {name}", { name: info.teacher?.split(" ")[0] ?? "" })}</ArrowLink></p>}
            <p className="mt-4 border-t border-line pt-4 text-[12px] text-muted">{t("Forgot the password of this child’s login?")} <ArrowLink href={`/parent/child/password?child=${child.id}`}>{t("Help reset password")}</ArrowLink></p>
          </Card>
          <Card className="p-6">
            <CardHeader title={t("Documents")} subtitle={t("Issued and verifiable")} />
            <ul className="mt-3 divide-y divide-line text-[13px]">
              {docs.length === 0 && <li className="py-2 text-muted">{t("No documents issued yet.")}</li>}
              {docs.map((d) => <li key={d.serial_no} className="flex items-center justify-between py-2"><Link className="font-bold text-ink hover:text-brand" href={`/documents/${d.serial_no}`}>{d.title}</Link><span className="text-[11px] text-muted">{date(d.issued_at)}</span></li>)}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
