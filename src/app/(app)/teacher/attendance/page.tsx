import type { Metadata } from "next";
import { AttendanceRegister } from "@/components/features/attendance-register";
import { RegisterPicker } from "@/components/features/register-picker";
import { PageHeader } from "@/components/shell/page-header";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty";
import { requireSchoolUser } from "@/lib/auth";
import { longDate, todayISO } from "@/lib/format";
import { getTeacher, mySections } from "@/lib/queries/teacher";

export const metadata: Metadata = { title: "Class attendance · School Pay" };

export default async function TeacherAttendance({ searchParams }: PageProps<"/teacher/attendance">) {
  const user = await requireSchoolUser(["teacher"]);
  const sp = await searchParams;
  const t = await getTeacher(user.id);
  const sections = await mySections(user.schoolId, t.employeeId);
  const today = todayISO();
  const onDate = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) && sp.date <= today ? sp.date : today;
  const section = sections.find((s) => s.id === Number(sp.section)) ?? sections.find((s) => s.is_class_teacher) ?? sections[0];
  if (!section) return <><PageHeader title="Class attendance" /><Card className="p-6"><EmptyState title="No classes assigned" body="Ask the school office to assign you a class." /></Card></>;
  return (
    <>
      <PageHeader title="Class attendance" subtitle={`${section.label} · ${longDate(onDate + "T12:00:00")}`} />
      <AttendanceRegister schoolId={user.schoolId} sectionId={section.id} onDate={onDate} today={today} reportHref="/teacher"
        picker={<RegisterPicker action="/teacher/attendance" sections={sections.map((s) => ({ id: s.id, label: s.label }))} sectionId={section.id} onDate={onDate} max={today} />} />
    </>
  );
}
