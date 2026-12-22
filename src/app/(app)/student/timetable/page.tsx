import type { Metadata } from "next";
import { FamilyPage, SimpleTable } from "@/components/features/family-page";
import { TimetableGrid } from "@/components/features/timetable-grid";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { requireSchoolUser } from "@/lib/auth";
import { weekBounds } from "@/lib/cover-core";
import { addDays } from "@/lib/date-range";
import { sql } from "@/lib/db";
import { dayMonth, todayISO } from "@/lib/format";
import { resolveChild } from "@/lib/queries/family";
import { STUDENT_QUICK } from "@/lib/queries/student-quick";
import { DAY_NAMES, PERIODS, getSectionWeek, getWeekCover } from "@/lib/queries/timetable";

export const metadata: Metadata = { title: "Weekly timetable · School Pay" };

export default async function StudentTimetable() {
  const user = await requireSchoolUser(["student"]);
  const { child: me } = await resolveChild(user);
  const today = todayISO();
  const now = new Date().toTimeString().slice(0, 5);
  const dow = new Date(today + "T12:00:00").getDay();
  const day = dow === 0 ? 1 : dow;
  const monday = weekBounds(day === dow ? today : addDays(today, 1))[0];
  const [week, cover, events] = await Promise.all([
    me.section_id ? getSectionWeek(user.schoolId, me.section_id) : Promise.resolve([]),
    me.section_id ? getWeekCover(user.schoolId, monday, { sectionId: me.section_id }) : Promise.resolve([]),
    sql<{ title: string; starts_on: string }[]>`select title, starts_at::date::text as starts_on from calendar_events where school_id = ${user.schoolId} and audience in ('all','students') and kind <> 'cover' and starts_at::date between ${today}::date and ${today}::date + 7 order by starts_at limit 3`,
  ]);
  const todays = week.filter((s) => s.day === day).sort((a, b) => a.period - b.period);
  const free = PERIODS.length - todays.length;
  const next = dow === day ? todays.find((s) => s.starts_at > now) : todays[0];
  return (
    <>
      <PageHeader title="Weekly timetable" subtitle={`Classes, rooms and teachers for the school week · ${me.class_label}`} />
      <FamilyPage
        stats={[
          { label: dow === day ? "Classes today" : "Classes Monday", value: todays.length, note: todays.length ? `${todays[0].starts_at}–${todays[todays.length - 1].ends_at}` : "No lessons" },
          { label: "Free periods", value: Math.max(0, free), note: "Study or library time" },
          { label: "Next room", value: next?.room || "—", note: next ? `${next.subject} · ${next.starts_at}` : "Done for the day", tone: "blue" },
          { label: "Subjects this week", value: new Set(week.map((s) => s.subject_id)).size, note: `${week.length} lessons in total` },
        ]}
        title={`${DAY_NAMES[day]} schedule`}
        subtitle="Updated from school records"
        table={<SimpleTable head={["Time", "Subject", "Teacher", "Room"]} empty="No lessons on this day." rows={todays.map((s) => [`${s.starts_at}–${s.ends_at}`, <span key="s" className="font-bold text-ink">{s.subject}</span>, cover.find((c) => c.day === s.day && c.period === s.period)?.cover ?? s.teacher ?? "—", s.room || "—"])} />}
        updatesTitle="Week notes"
        updates={events.map((e) => `${e.title} · ${dayMonth(e.starts_on + "T12:00:00")}`)}
        quick={STUDENT_QUICK}
      >
        <Card className="p-6">
          <CardHeader title="Full week" subtitle="Today is highlighted" />
          <TimetableGrid slots={week} label="class" highlightDay={day} cover={cover} />
        </Card>
      </FamilyPage>
    </>
  );
}
