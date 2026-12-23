import { requirePermission } from "@/lib/permissions";
import type { Metadata } from "next";
import { AttendanceRegister } from "@/components/features/attendance-register";
import { RegisterPicker } from "@/components/features/register-picker";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/form";
import { decideLeave } from "@/lib/actions/family";
import { sql } from "@/lib/db";
import { dayMonth } from "@/lib/format";
import { EmptyState } from "@/components/ui/empty";
import { requireSchoolUser } from "@/lib/auth";
import { longDate, todayISO } from "@/lib/format";
import { getTeacher, mySections } from "@/lib/queries/teacher";

export const metadata: Metadata = { title: "Class attendance · School Pay" };

export default async function TeacherAttendance({ searchParams }: PageProps<"/teacher/attendance">) {
  const user = await requireSchoolUser(["teacher"]);
  await requirePermission(user, "attendance.mark");
  const sp = await searchParams;
  const t = await getTeacher(user.id);
  const sections = await mySections(user.schoolId, t.employeeId);
  const today = todayISO();
  const onDate = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) && sp.date <= today ? sp.date : today;
  const section = sections.find((s) => s.id === Number(sp.section)) ?? sections.find((s) => s.is_class_teacher) ?? sections[0];
  if (!section) return <><PageHeader title="Class attendance" /><Card className="p-6"><EmptyState title="No classes assigned" body="Ask the school office to assign you a class." /></Card></>;
  const leaves = await sql<{ id: number; student: string; section: string; from_date: string; to_date: string; reason: string; parent: string | null }[]>`
    select l.id, s.full_name as student, c.name || se.name as section, l.from_date::text, l.to_date::text, l.reason, u.name as parent
    from student_leave l join students s on s.id = l.student_id join sections se on se.id = s.section_id join classes c on c.id = se.class_id
    left join users u on u.id = l.requested_by where l.status = 'pending' and l.school_id = ${user.schoolId} and case when se.id in ${sql(sections.map((x) => x.id))} then ${t.employeeId} in (section_teacher_on(se.id, ${today}), standing_teacher_on(se.id, ${today})) else false end order by l.from_date`;
  return (
    <>
      <PageHeader title="Class attendance" subtitle={`${section.label} · ${longDate(onDate + "T12:00:00")}`} />
      {sp.leave && <div className="mb-4"><Notice>Leave {String(sp.leave)}. The parent has been notified{sp.leave === "approved" ? " and the register updated" : ""}.</Notice></div>}
      {sp.error === "leave" && <div className="mb-4"><Notice tone="coral">Only the class teacher can decide this leave request.</Notice></div>}
      {leaves.length > 0 && (
        <Card className="mb-6 p-6">
          <CardHeader title="Leave requests" subtitle={`${leaves.length} waiting for you as class teacher`} />
          <ul className="mt-3 divide-y divide-line">
            {leaves.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-[13px]">
                <div><p className="font-bold text-ink">{l.student} <span className="font-normal text-muted">· {l.section} · {dayMonth(l.from_date + "T12:00:00")}{l.to_date !== l.from_date ? ` – ${dayMonth(l.to_date + "T12:00:00")}` : ""}</span></p><p className="text-[12px] text-muted">{l.reason}{l.parent ? ` · requested by ${l.parent}` : ""}</p></div>
                <div className="flex gap-2">
                  <form action={decideLeave.bind(null, l.id, "rejected")}><Button size="sm" variant="secondary">Decline</Button></form>
                  <form action={decideLeave.bind(null, l.id, "approved")}><Button size="sm">Approve</Button></form>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <AttendanceRegister schoolId={user.schoolId} sectionId={section.id} onDate={onDate} today={today} reportHref="/teacher"
        picker={<RegisterPicker action="/teacher/attendance" sections={sections.map((s) => ({ id: s.id, label: s.label }))} sectionId={section.id} onDate={onDate} max={today} />} />
    </>
  );
}
