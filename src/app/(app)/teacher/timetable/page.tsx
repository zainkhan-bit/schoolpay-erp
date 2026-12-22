import type { Metadata } from "next";
import { AssignmentList } from "@/components/features/assignment-list";
import { TimetableGrid } from "@/components/features/timetable-grid";
import { WeekNav } from "@/components/features/week-nav";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { PrintButton } from "@/components/ui/print-button";
import { requireSchoolUser } from "@/lib/auth";
import { todayISO } from "@/lib/format";
import { listAssignments } from "@/lib/assignments";
import { weekBounds, weekParam } from "@/lib/cover-core";
import { getTeacherWeek, getWeekCover } from "@/lib/queries/timetable";
import { getTeacher } from "@/lib/queries/teacher";

export const metadata: Metadata = { title: "My timetable · School Pay" };

export default async function TeacherTimetable({ searchParams }: PageProps<"/teacher/timetable">) {
  const user = await requireSchoolUser(["teacher"]);
  const t = await getTeacher(user.id);
  const today = todayISO(), current = weekBounds(today)[0];
  const monday = weekParam((await searchParams).week, current);
  const [slots, cover, assignments] = await Promise.all([getTeacherWeek(user.schoolId, t.employeeId), getWeekCover(user.schoolId, monday, { teacherId: t.employeeId }), listAssignments(user.schoolId, { today, employeeId: t.employeeId, limit: 30 })]);
  const day = monday === current ? new Date(today + "T12:00:00").getDay() : undefined;
  return (
    <>
      <PageHeader title="My timetable" subtitle={`${t.name} · ${slots.length} lessons a week`} actions={<PrintButton />} />
      <Card className="p-5"><CardHeader title="Weekly timetable" subtitle="Today is highlighted. Cover lessons show in amber." action={<WeekNav monday={monday} current={current} href={(m) => `/teacher/timetable?week=${m}`} />} /><TimetableGrid slots={slots} label="class" highlightDay={day} cover={cover} /></Card>
      <Card className="mt-6 p-5"><CardHeader title="My assignments" subtitle="Classes and sections you are responsible for or cover" /><AssignmentList rows={assignments} today={today} caption="My assignments" empty="No class or section is assigned to you." /></Card>
    </>
  );
}
