import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ArrowLink, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { StatCard } from "@/components/ui/stat";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { date, greeting, todayISO } from "@/lib/format";
import { DAY_NAMES, getTeacherWeek } from "@/lib/queries/timetable";
import { getTeacher, myHomework, mySections, possibleSections } from "@/lib/queries/teacher";
import { myCoverLessons } from "@/lib/queries/cover";

export const metadata: Metadata = { title: "My dashboard · School Pay" };

export default async function TeacherHome() {
  const user = await requireSchoolUser(["teacher"]);
  const t = await getTeacher(user.id);
  const today = todayISO();
  const dow = new Date(today + "T12:00:00").getDay();
  const [sections, week, homework] = await Promise.all([mySections(user.schoolId, t.employeeId), getTeacherWeek(user.schoolId, t.employeeId), myHomework(t.employeeId)]);
  const todays = week.filter((s) => s.day === dow).sort((a, b) => a.period - b.period);
  const q0 = sql<{ id: number; marked: number; students: number }[]>`
    select se.id, (select count(*) from attendance a join students s on s.id = a.student_id where s.section_id = se.id and a.on_date = ${today})::int as marked,
      (select count(*) from students s where s.section_id = se.id and s.status = 'active')::int as students
    from sections se join classes c on c.id = se.class_id where c.school_id = ${user.schoolId} and case when se.id in ${possibleSections(sql`${t.employeeId}::int`, today)} then section_teacher_on(se.id, ${today}) = ${t.employeeId} else false end`;
  const q1 = sql<{ id: number; name: string; missing: number }[]>`
    select e.id, e.name, (select count(*) from section_subjects ss join students s on s.section_id = ss.section_id and s.status = 'active'
      left join exam_marks m on m.exam_id = e.id and m.student_id = s.id and m.subject_id = ss.subject_id
      where ss.teacher_id = ${t.employeeId} and m.marks is null)::int as missing
    from exams e where e.school_id = ${user.schoolId} and e.status in ('in_progress','marking') order by e.starts_on desc limit 1`;
  const q2 = sql<{ section: string; period: number; subject: string | null }[]>`
    select c.name || se.name as section, ts.period, su.name as subject from cover_assignments ca join timetable_slots ts on ts.id = ca.slot_id
    join sections se on se.id = ts.section_id join classes c on c.id = se.class_id left join subjects su on su.id = ts.subject_id
    where ca.cover_teacher_id = ${t.employeeId} and ca.on_date = ${today}`;
  const [registers, [exam], cover, upcoming] = await Promise.all([q0, q1, q2, myCoverLessons(t.employeeId, 7)]);
  const nextCovers = upcoming.filter((c) => c.on_date > today);
  const pendingRegisters = registers.filter((r) => r.marked < r.students);
  const toMark = homework.reduce((a, h) => a + h.to_mark, 0);
  return (
    <>
      <PageHeader title={`${greeting()}, ${t.name.split(" ")[0]}`} subtitle={`${DAY_NAMES[dow] ?? "Sunday"} · ${todays.length} lesson${todays.length === 1 ? "" : "s"} today · ${sections.length} classes`} />
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Lessons today" value={todays.length + cover.length} note={cover.length ? `${cover.length} cover lesson${cover.length > 1 ? "s" : ""}` : "From your timetable"} live />
        <StatCard label="Registers to take" value={pendingRegisters.length} note={registers.length ? `${registers.length} class${registers.length > 1 ? "es" : ""} as class teacher` : "Not a class teacher"} tone={pendingRegisters.length ? "amber" : "brand"} />
        <StatCard label="Marks missing" value={exam?.missing ?? 0} note={exam?.name ?? "No exam open for marking"} tone={exam?.missing ? "coral" : "brand"} />
        <StatCard label="Homework to mark" value={toMark} note={`${homework.filter((h) => h.due_on >= today).length} active assignments`} tone={toMark ? "blue" : "brand"} />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="p-6">
          <CardHeader title="Today’s lessons" subtitle={date(today + "T12:00:00")} action={<ArrowLink href="/teacher/timetable">Full timetable</ArrowLink>} />
          {todays.length + cover.length === 0 ? <p className="mt-4 text-[13px] text-muted">No lessons today.</p> : (
            <ol className="mt-4 divide-y divide-line">
              {todays.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 py-3 text-[13px]">
                  <div className="flex items-center gap-3"><span className="w-[92px] text-[12px] font-bold text-muted">{s.starts_at}–{s.ends_at}</span><div><p className="font-bold text-ink">{s.section} · {s.subject}</p><p className="text-[11px] text-muted">Period {s.period}{s.room ? ` · ${s.room}` : ""}</p></div></div>
                  <ButtonLink href={`/teacher/attendance?section=${s.section_id}`} size="sm" variant="secondary">Register</ButtonLink>
                </li>
              ))}
              {cover.map((c, i) => <li key={`c${i}`} className="flex items-center gap-3 py-3 text-[13px]"><Badge tone="amber">Cover</Badge><span className="font-bold text-ink">{c.section} · {c.subject ?? "Lesson"}</span><span className="text-muted">Period {c.period}</span></li>)}
            </ol>
          )}
        </Card>
        <div className="space-y-6">
          {nextCovers.length > 0 && (
            <Card className="p-6">
              <CardHeader title="Upcoming cover lessons" subtitle="Lessons you are taking for a colleague on leave" />
              <ul className="mt-3 divide-y divide-line">
                {nextCovers.map((c, i) => (
                  <li key={i} className="py-2 text-[12px]">
                    <p><span className="font-bold text-ink">{date(c.on_date + "T12:00:00")} · P{c.period} {c.starts_at}</span> <span className="text-muted">· {c.section} · {c.subject}</span></p>
                    <p className="text-[11px] text-muted">For {c.absent ?? "a colleague"}{c.note ? ` · ${c.note}` : ""}</p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card className="p-6">
            <CardHeader title="My classes" />
            <ul className="mt-3 divide-y divide-line">
              {sections.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-2 py-2 text-[12px]">
                  <span><span className="font-bold text-ink">{s.label}</span> <span className="text-muted">· {s.subjects.map((x) => x.name).join(", ") || (s.covering ? "Cover" : "Class teacher")} · {s.students}</span></span>
                  {s.covering ? <Badge tone="amber">Covering today</Badge> : s.is_class_teacher && <Badge tone="blue">Class teacher</Badge>}
                </li>
              ))}
            </ul>
          </Card>
          <Card className="p-6">
            <CardHeader title="Next steps" />
            <ul className="mt-3 space-y-2 text-[13px]">
              {pendingRegisters.map((r) => <li key={r.id}><Link className="font-bold text-brand" href={`/teacher/attendance?section=${r.id}`}>Take today’s register ({r.marked}/{r.students})</Link></li>)}
              {exam && exam.missing > 0 && <li><Link className="font-bold text-brand" href="/teacher/gradebook">Enter {exam.missing} missing marks for {exam.name}</Link></li>}
              {toMark > 0 && <li><Link className="font-bold text-brand" href="/teacher/homework">Mark {toMark} homework submissions</Link></li>}
              {!pendingRegisters.length && !(exam?.missing) && !toMark && <li className="text-muted">You’re all caught up.</li>}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
