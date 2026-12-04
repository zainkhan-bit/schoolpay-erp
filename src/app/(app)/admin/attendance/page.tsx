import type { Metadata } from "next";
import Link from "next/link";
import { AttendanceRegister } from "@/components/features/attendance-register";
import { RegisterPicker } from "@/components/features/register-picker";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Meter } from "@/components/ui/bars";
import { Card, CardHeader } from "@/components/ui/card";
import { requireSchoolUser } from "@/lib/auth";
import { longDate, todayISO } from "@/lib/format";
import { getSectionsOverview } from "@/lib/queries/attendance";
import { listSectionsWithClass } from "@/lib/queries/students";

export const metadata: Metadata = { title: "Attendance · School Pay" };

export default async function AdminAttendancePage({ searchParams }: PageProps<"/admin/attendance">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const today = todayISO();
  const onDate = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) && sp.date <= today ? sp.date : today;
  const sections = await listSectionsWithClass(user.schoolId);
  const sectionId = sp.section ? Number(sp.section) : null;
  const actions = (
    <>
      <ButtonLink href="/admin/attendance" variant="secondary" size="sm">All sections</ButtonLink>
      <ButtonLink href="/admin/attendance/exceptions" variant="secondary" size="sm">Sync & exceptions</ButtonLink>
      <ButtonLink href="/admin/devices" variant="secondary" size="sm">Biometric devices</ButtonLink>
      <ButtonLink href="/hr/attendance/qr" variant="secondary" size="sm">Staff QR attendance</ButtonLink>
    </>
  );

  if (sectionId) {
    const label = sections.find((s) => s.id === sectionId)?.label ?? "Section";
    return (
      <>
        <PageHeader title="Attendance register" subtitle={`${label} · ${longDate(onDate + "T12:00:00")}`} actions={actions} />
        <AttendanceRegister
          schoolId={user.schoolId}
          sectionId={sectionId}
          onDate={onDate}
          today={today}
          reportHref={`/admin/reports?type=attendance&section=${sectionId}`}
          picker={<RegisterPicker action="/admin/attendance" sections={sections} sectionId={sectionId} onDate={onDate} max={today} />}
        />
      </>
    );
  }

  const overview = await getSectionsOverview(user.schoolId, onDate);
  const totals = overview.reduce((t, s) => ({ students: t.students + s.students, marked: t.marked + s.marked, present: t.present + s.present, absent: t.absent + s.absent }), { students: 0, marked: 0, present: 0, absent: 0 });
  const notTaken = overview.filter((s) => s.marked < s.students);
  return (
    <>
      <PageHeader title="Attendance" subtitle={`${longDate(onDate + "T12:00:00")} · ${totals.present.toLocaleString()} present, ${totals.absent} absent, ${(totals.students - totals.marked).toLocaleString()} not marked`} actions={actions} />
      {notTaken.length > 0 && (
        <Card className="mb-4 flex flex-wrap items-center gap-3 border-amber bg-amber-soft p-4">
          <p className="flex-1 text-[12px] font-bold text-ink">{notTaken.length} section{notTaken.length === 1 ? " has" : "s have"} not completed the register: {notTaken.map((s) => s.label).join(", ")}</p>
          <ButtonLink href={`/admin/attendance?section=${notTaken[0].id}&date=${onDate}`} size="sm">Open {notTaken[0].label}</ButtonLink>
        </Card>
      )}
      <Card className="p-5">
        <CardHeader title="Sections" subtitle="Open a section to take or correct the register" action={<form action="/admin/attendance"><input type="date" name="date" defaultValue={onDate} max={today} aria-label="Date" className="h-8 rounded-12 border border-line px-2 text-[12px]" /> <button className="text-[11px] font-bold text-brand">Go</button></form>} />
        <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {overview.map((s) => {
            const pct = s.marked ? (s.present / s.marked) * 100 : 0;
            return (
              <li key={s.id}>
                <Link href={`/admin/attendance?section=${s.id}&date=${onDate}`} className="block rounded-12 border border-line p-4 hover:border-brand">
                  <div className="flex items-center justify-between">
                    <span className="text-[15px] font-bold text-ink">{s.label}</span>
                    <span className="text-[12px] font-bold text-brand">{s.marked ? `${pct.toFixed(1)}%` : "Not taken"}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-muted">{s.class_teacher ?? "No class teacher"} · {s.students} students</p>
                  <div className="mt-3"><Meter value={pct} tone={!s.marked ? "amber" : pct < 85 ? "coral" : "brand"} /></div>
                  <p className="mt-2 text-[10px] text-muted">{s.absent} absent · {s.students - s.marked} unmarked</p>
                </Link>
              </li>
            );
          })}
        </ul>
      </Card>
    </>
  );
}
