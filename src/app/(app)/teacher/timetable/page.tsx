import type { Metadata } from "next";
import { TimetableGrid } from "@/components/features/timetable-grid";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { PrintButton } from "@/components/ui/print-button";
import { requireSchoolUser } from "@/lib/auth";
import { todayISO } from "@/lib/format";
import { getTeacherWeek } from "@/lib/queries/timetable";
import { getTeacher } from "@/lib/queries/teacher";

export const metadata: Metadata = { title: "My timetable · School Pay" };

export default async function TeacherTimetable() {
  const user = await requireSchoolUser(["teacher"]);
  const t = await getTeacher(user.id);
  const slots = await getTeacherWeek(user.schoolId, t.employeeId);
  const day = new Date(todayISO() + "T12:00:00").getDay();
  return (
    <>
      <PageHeader title="My timetable" subtitle={`${t.name} · ${slots.length} lessons a week`} actions={<PrintButton />} />
      <Card className="p-5"><CardHeader title="Weekly timetable" subtitle="Today is highlighted" /><TimetableGrid slots={slots} label="class" highlightDay={day} /></Card>
    </>
  );
}
