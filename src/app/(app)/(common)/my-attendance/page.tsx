import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, FieldGrid } from "@/components/ui/field";
import { Notice } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { date, longDate, todayISO } from "@/lib/format";

export const metadata: Metadata = { title: "My attendance · School Pay" };
type Day = { on_date: string; status: string; check_in: string | null; check_out: string | null; source: string; scan_out_required: boolean | null };

export default async function MyAttendance({ searchParams }: PageProps<"/my-attendance">) {
  const user = await requireSchoolUser();
  if (user.role === "parent" || user.role === "student") redirect("/forbidden");
  const sp = await searchParams;
  const [emp] = await sql<{ id: number }[]>`select id from employees where user_id = ${user.id}`;
  const days = emp ? await sql<Day[]>`
    select a.on_date::text, a.status, to_char(a.check_in, 'HH24:MI') as check_in, to_char(a.check_out, 'HH24:MI') as check_out, a.source, q.scan_out_required
    from staff_attendance a left join qr_sessions q on q.id = a.qr_session_id where a.employee_id = ${emp.id} order by a.on_date desc limit 30` : [];
  const today = days.find((d) => d.on_date === todayISO());
  const [k] = emp ? await sql<{ present: number; late: number; absent: number }[]>`
    select count(*) filter (where status = 'present')::int as present, count(*) filter (where status = 'late')::int as late, count(*) filter (where status = 'absent')::int as absent
    from staff_attendance where employee_id = ${emp.id} and on_date >= date_trunc('month', current_date)` : [{ present: 0, late: 0, absent: 0 }];
  return (
    <>
      <PageHeader title="Staff check-in and check-out" subtitle="Your recorded check-in and check-out times and scan-out requirements" actions={<ButtonLink href="/my-attendance/scan" size="sm">Open QR scanner</ButtonLink>} />
      {sp.checked_in && <div className="mb-4"><Notice>Checked in. Have a good day.</Notice></div>}
      {sp.checked_out && <div className="mb-4"><Notice>Checked out.</Notice></div>}
      {!emp && <div className="mb-4"><Notice tone="amber">Your account isn’t linked to an employee record, so attendance can’t be recorded. Ask HR to link it.</Notice></div>}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="p-6">
          <CardHeader title={`Today · ${longDate(todayISO())}`} />
          <div className="mt-4"><FieldGrid>
            <Field label="Check-in" value={today?.check_in ?? "Not recorded"} />
            <Field label="Check-out" value={today?.check_out ?? (today?.check_in ? (today.scan_out_required === false ? "Not required" : "Pending · scan if required") : "—")} />
            <Field label="Status" value={today ? <StatusBadge status={today.status} /> : "Not marked"} />
            <Field label="Recorded by" value={today ? (today.source === "qr" ? "QR scan" : today.source === "biometric" ? "Biometric device" : "Manual entry") : "—"} />
          </FieldGrid></div>
          <div className="mt-6"><DataTable rows={days} rowKey={(r) => r.on_date} empty="No attendance recorded yet." columns={[
            { key: "d", header: "Date", cell: (r) => date(r.on_date) },
            { key: "i", header: "Check-in", cell: (r) => r.check_in ?? "—" },
            { key: "o", header: "Check-out", cell: (r) => r.check_out ?? "—" },
            { key: "s", header: "Source", cell: (r) => r.source },
            { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
          ]} /></div>
        </Card>
        <Card className="h-fit p-6">
          <CardHeader title="This month" />
          <dl className="mt-4 space-y-2 text-[12px]">
            <div className="flex justify-between"><dt className="text-muted">On time</dt><dd className="font-bold">{k.present}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">Late</dt><dd className="font-bold">{k.late}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">Absent</dt><dd className="font-bold">{k.absent}</dd></div>
          </dl>
          <p className="mt-4 text-[11px] text-muted">Think a time is wrong? Raise it with HR from <a className="font-bold text-brand" href="/complaints">Complaints</a>; corrections are logged with a reason.</p>
        </Card>
      </div>
    </>
  );
}
