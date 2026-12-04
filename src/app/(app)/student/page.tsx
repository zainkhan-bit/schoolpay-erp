import type { Metadata } from "next";
import Link from "next/link";
import { FamilyPage, SimpleTable } from "@/components/features/family-page";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dayMonth, greeting, todayISO } from "@/lib/format";
import { attendanceSummary, childResults, familyNotices, resolveChild } from "@/lib/queries/family";
import { STUDENT_QUICK } from "@/lib/queries/student-quick";
import { DAY_NAMES, getSectionWeek } from "@/lib/queries/timetable";

export const metadata: Metadata = { title: "My school day · School Pay" };

export default async function StudentHome() {
  const user = await requireSchoolUser(["student"]);
  const { child: me } = await resolveChild(user);
  const today = todayISO();
  const dow = new Date(today + "T12:00:00").getDay();
  const [week, att, res, notices, open] = await Promise.all([
    me.section_id ? getSectionWeek(user.schoolId, me.section_id) : Promise.resolve([]),
    attendanceSummary(me.id),
    childResults(me.id, me.section_id, user.schoolId),
    familyNotices(user.schoolId, "students", 4),
    sql<{ id: number; title: string; subject: string; due_on: string }[]>`
      select h.id, h.title, su.name as subject, h.due_on::text from homework h join subjects su on su.id = h.subject_id
      left join homework_submissions hs on hs.homework_id = h.id and hs.student_id = ${me.id}
      where h.section_id = ${me.section_id ?? 0} and hs.id is null and h.due_on >= ${today} order by h.due_on limit 5`,
  ]);
  const todays = week.filter((s) => s.day === dow).sort((a, b) => a.period - b.period);
  const dueToday = open.filter((h) => h.due_on === today).length;
  return (
    <>
      <PageHeader title={`${greeting()}, ${me.full_name.split(" ")[0]}`} subtitle={`${me.class_label} · ${DAY_NAMES[dow] || "Sunday"} · ${todays.length} lesson${todays.length === 1 ? "" : "s"} today`} />
      <FamilyPage
        stats={[
          { label: "Classes today", value: todays.length, note: todays.length ? `${todays[0].starts_at}–${todays[todays.length - 1].ends_at}` : "No lessons" },
          { label: "Open tasks", value: open.length, note: dueToday ? `${dueToday} due today` : "Nothing due today", tone: dueToday ? "amber" : "brand" },
          { label: "Attendance", value: att.rate == null ? "—" : `${att.rate.toFixed(1)}%`, note: `${att.absent} absent · ${att.late} late`, tone: "blue" },
          { label: "Term average", value: res?.avg == null ? "—" : `${res.avg.toFixed(1)}%`, note: res?.rank ? `Rank ${res.rank} of ${res.classSize}` : "No results yet" },
        ]}
        title="Today’s schedule"
        subtitle="Updated from school records"
        table={<SimpleTable head={["Time", "Subject", "Teacher", "Room"]} empty="No lessons today." rows={todays.map((s) => [s.starts_at, <span key="s" className="font-bold text-ink">{s.subject}</span>, s.teacher ?? "—", s.room || "—"])} />}
        updatesTitle="Notices"
        updates={notices.map((n) => <span key={n.id}>{n.pinned && <Badge tone="amber">Pinned</Badge>} {n.title}</span>)}
        quick={STUDENT_QUICK}
      >
        <div className="rounded-16 border border-line bg-paper p-6 shadow-card">
          <h2 className="text-[16px] font-bold text-ink">Up next</h2>
          <ul className="mt-3 divide-y divide-line text-[13px]">
            {open.length === 0 && <li className="py-2 text-muted">No open homework. Nice work.</li>}
            {open.map((h) => <li key={h.id} className="flex items-center justify-between py-2"><Link href={`/student/homework?open=${h.id}`} className="font-bold text-ink hover:text-brand">{h.title} <span className="font-normal text-muted">· {h.subject}</span></Link><Badge tone={h.due_on === today ? "amber" : "blue"}>{h.due_on === today ? "Due today" : dayMonth(h.due_on + "T12:00:00")}</Badge></li>)}
          </ul>
        </div>
      </FamilyPage>
    </>
  );
}
