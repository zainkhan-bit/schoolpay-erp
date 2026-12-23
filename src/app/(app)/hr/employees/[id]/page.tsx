import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, FieldGrid } from "@/components/ui/field";
import { Notice } from "@/components/ui/form";
import { Ring } from "@/components/ui/ring";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { keptLink } from "@/lib/flash-link";
import { date, pkr } from "@/lib/format";
import { getEmployee, getEmployeeAttendance } from "@/lib/queries/hr";

export const metadata: Metadata = { title: "Employee · School Pay" };

export default async function EmployeePage({ params, searchParams }: PageProps<"/hr/employees/[id]">) {
  const user = await requireSchoolUser(["hr_officer", "school_admin"]);
  const sp = await searchParams;
  const e = await getEmployee(user.schoolId, Number((await params).id));
  if (!e) notFound();
  const [att, slips, leave, teaching] = await Promise.all([
    getEmployeeAttendance(e.id),
    sql<{ id: number; period: string; net: number; status: string }[]>`select p.id, r.period, p.net, p.status from payslips p join payroll_runs r on r.id = p.run_id where p.employee_id = ${e.id} order by r.id desc limit 6`,
    sql<{ id: number; kind: string; from_date: string; to_date: string; status: string }[]>`select id, kind, from_date::text, to_date::text, status from leave_requests where employee_id = ${e.id} order by from_date desc limit 6`,
    sql<{ label: string; subject: string }[]>`select c.name || se.name as label, su.name as subject from section_subjects ss join sections se on se.id = ss.section_id join classes c on c.id = se.class_id join subjects su on su.id = ss.subject_id where ss.teacher_id = ${e.id} order by c.grade_level, se.name`,
  ]);
  const invite = sp.saved ? await keptLink(`employee-${e.id}`) : null;
  const presentPct = att.days ? ((att.present + att.late) / (att.days - att.leave || 1)) * 100 : 0;
  return (
    <>
      <PageHeader title="Employee profile" subtitle={`${e.name} · ${e.employee_no}`} actions={<><ButtonLink href={`/hr/employees/${e.id}/edit`} size="sm">Edit record</ButtonLink><ButtonLink href={`/hr/letters?employee=${e.id}`} variant="secondary" size="sm">Issue letter</ButtonLink></>} />
      {sp.saved && <div className="mb-4"><Notice>Employee record saved.</Notice></div>}
      {invite && <div className="mb-4"><Notice tone="blue">Login created. Share this one-time link so they can set a password (valid 7 days): <span className="break-all underline">{invite}</span></Notice></div>}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-6">
          <Card className="p-6">
            <div className="flex flex-wrap items-center gap-4">
              <Avatar name={e.name} size={64} />
              <div className="min-w-0 flex-1"><p className="text-[22px] font-bold text-ink">{e.name}</p><p className="text-[12px] text-muted">{e.designation} · {e.department}</p></div>
              {e.status === "on_leave" ? <Badge tone="blue">On leave</Badge> : e.status === "resigned" ? <Badge tone="gray">Resigned</Badge> : e.probation ? <Badge tone="amber">Probation</Badge> : <Badge>Active</Badge>}
            </div>
            <div className="mt-6"><FieldGrid>
              <Field label="Phone" value={e.phone || "Not on file"} /><Field label="Email" value={e.email || "Not on file"} />
              <Field label="CNIC" value={e.cnic || "Not on file"} /><Field label="Joined" value={date(e.joined_on)} />
              <Field label="Basic salary" value={pkr(e.basic_salary)} /><Field label="Allowances" value={pkr(e.allowances)} />
              <Field label="Login" value={e.user_id ? "Has an account" : "No login"} /><Field label="Employee no." value={e.employee_no} />
            </FieldGrid></div>
          </Card>
          {teaching.length > 0 && (
            <Card className="p-5">
              <CardHeader title="Teaching load" subtitle={`${teaching.length} section subjects`} action={<Link className="text-[11px] font-bold text-brand" href={`/admin/timetable?view=teacher&teacher=${e.id}`}>Timetable →</Link>} />
              <div className="mt-3 flex flex-wrap gap-2">{teaching.map((t) => <Badge key={t.label + t.subject} tone="blue">{t.label} · {t.subject}</Badge>)}</div>
            </Card>
          )}
          <Card className="p-5">
            <CardHeader title="Payslips" />
            <ul className="mt-3">{slips.map((s) => <li key={s.id} className="flex justify-between border-b border-line py-3 text-[12px] last:border-0"><Link href={`/payslips/${s.id}`} className="font-bold text-ink hover:text-brand">{s.period}</Link><span className="text-muted">{pkr(s.net)} · {s.status}</span></li>)}</ul>
          </Card>
        </div>
        <div className="space-y-6">
          <Card className="p-5">
            <CardHeader title="Attendance" subtitle="Last 60 days" />
            <div className="mt-4 flex items-center gap-4">
              <Ring value={presentPct} size={96}><span className="text-[16px] font-bold">{Math.round(presentPct)}%</span></Ring>
              <ul className="text-[12px] text-muted"><li>{att.present} present</li><li>{att.late} late</li><li>{att.absent} absent</li><li>{att.leave} on leave</li></ul>
            </div>
          </Card>
          <Card className="p-5">
            <CardHeader title="Leave history" action={<Link className="text-[11px] font-bold text-brand" href="/hr/leave">All →</Link>} />
            <ul className="mt-3">
              {leave.length === 0 && <li className="py-3 text-[12px] text-muted">No leave requests.</li>}
              {leave.map((l) => <li key={l.id} className="flex justify-between border-b border-line py-3 text-[12px] last:border-0"><span><b className="text-ink capitalize">{l.kind}</b><br /><span className="text-muted">{date(l.from_date)} – {date(l.to_date)}</span></span><Badge tone={l.status === "approved" ? "mint" : l.status === "pending" ? "amber" : "gray"}>{l.status}</Badge></li>)}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
