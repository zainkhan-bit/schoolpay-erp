import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dayMonth } from "@/lib/format";
import { resolveExceptions } from "./actions";

export const metadata: Metadata = { title: "Attendance sync & exceptions · School Pay" };
const str = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : undefined);

export default async function ExceptionsPage({ searchParams }: PageProps<"/admin/attendance/exceptions">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const status = str(sp.status) ?? "open";
  const device = Number(str(sp.device)) || 0;
  const from = str(sp.from), to = str(sp.to);
  const [devices, rows] = await Promise.all([
    sql<{ id: number; name: string; serial_no: string }[]>`select id, name, serial_no from biometric_devices where school_id = ${user.schoolId} order by id`,
    sql<{ id: number; person_name: string; person_kind: string; on_date: string; issue: string; status: string; resolution: string; device: string | null; ref: string | null }[]>`
      select x.id, x.person_name, x.person_kind, x.on_date::text, x.issue, x.status, x.resolution, d.serial_no as device, coalesce(s.admission_no, e.employee_no) as ref
      from attendance_exceptions x left join biometric_devices d on d.id = x.device_id left join students s on s.id = x.student_id left join employees e on e.id = x.employee_id
      where x.school_id = ${user.schoolId} ${status !== "all" ? sql`and x.status = ${status}` : sql``} ${device ? sql`and x.device_id = ${device}` : sql``}
        ${from ? sql`and x.on_date >= ${from}` : sql``} ${to ? sql`and x.on_date <= ${to}` : sql``}
      order by x.on_date desc, x.id desc`,
  ]);
  const qs = new URLSearchParams(Object.entries({ status, device: device ? String(device) : "", from: from ?? "", to: to ?? "" }).filter(([, v]) => v));
  const back = `/admin/attendance/exceptions?${qs}`;
  return (
    <>
      <PageHeader title="Attendance sync & exceptions" subtitle="Punches the devices could not match, with corrections and an audit trail" actions={<ButtonLink href="/admin/devices" variant="secondary" size="sm">Devices</ButtonLink>} />
      {sp.resolved && <div className="mb-4"><Notice>{String(sp.resolved)} exception(s) resolved and attendance updated.</Notice></div>}
      {sp.error && <div className="mb-4"><Notice tone="coral">Select at least one exception.</Notice></div>}
      <form action="/admin/attendance/exceptions" className="mb-6">
        <Card className="p-5">
          <div className="flex flex-wrap items-end gap-3">
            <FormField label="From" name="from"><Input id="from" name="from" type="date" defaultValue={from} /></FormField>
            <FormField label="To" name="to"><Input id="to" name="to" type="date" defaultValue={to} /></FormField>
            <FormField label="Device" name="device"><Select id="device" name="device" defaultValue={device || ""}><option value="">All devices</option>{devices.map((d) => <option key={d.id} value={d.id}>{d.serial_no} · {d.name}</option>)}</Select></FormField>
            <FormField label="Status" name="status"><Select id="status" name="status" defaultValue={status}><option value="open">Unmatched / open</option><option value="resolved">Resolved</option><option value="ignored">Ignored</option><option value="all">All</option></Select></FormField>
            <Button variant="secondary">Filter</Button>
          </div>
        </Card>
      </form>
      <form action={resolveExceptions}>
        <input type="hidden" name="back" value={back} />
        <BuilderLayout
          summary={[["Shown", rows.length], ["Open", rows.filter((r) => r.status === "open").length], ["Device", device ? devices.find((d) => d.id === device)?.serial_no ?? "—" : "All"], ["Status", status]]}
          steps={[{ label: "Resolve unmatched events", done: rows.every((r) => r.status !== "open") }, { label: "Approve correction", done: false }, { label: "Audit trail", done: true }]}
          actions={<><ButtonLink href="/admin/attendance" variant="secondary">Cancel</ButtonLink><Button type="submit">Resolve selected</Button></>}
          preview={
            <Card className="p-6">
              <CardHeader title="Correction" subtitle="Applied to every selected exception" />
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <FormField label="Outcome" name="outcome"><Select id="outcome" name="outcome" defaultValue="present"><option value="present">Mark present</option><option value="late">Mark late</option><option value="absent">Mark absent</option><option value="ignore">Ignore (no change)</option></Select></FormField>
                <FormField label="Reason" name="note"><Input id="note" name="note" placeholder="Verified by class teacher" /></FormField>
              </div>
            </Card>
          }
        >
          <Card className="p-5">
            <CardHeader title="Exceptions" subtitle={`${rows.length} events`} />
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[620px] text-left text-[12px]">
                <thead><tr className="bg-canvas text-[10px] font-bold text-muted uppercase"><th className="rounded-l-12 px-3 py-[10px]"><span className="sr-only">Select</span></th><th>Person</th><th>Date</th><th>Device</th><th>Issue</th><th className="rounded-r-12">Status</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-b border-line last:border-0">
                      <td className="px-3 py-3">{r.status === "open" && <input type="checkbox" name="ids" value={r.id} aria-label={`Select ${r.person_name}`} defaultChecked />}</td>
                      <td><b className="text-ink">{r.person_name}</b><br /><span className="text-muted">{r.ref ?? r.person_kind}</span></td>
                      <td className="text-muted">{dayMonth(r.on_date)}</td><td className="text-muted">{r.device ?? "—"}</td>
                      <td>{r.issue}{r.resolution && <p className="text-[10px] text-muted">→ {r.resolution}</p>}</td>
                      <td>{r.status === "open" ? <Badge tone="coral">Unmatched</Badge> : r.status === "ignored" ? <Badge tone="gray">Ignored</Badge> : <Badge>Resolved</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length && <p className="py-10 text-center text-[12px] text-muted">No exceptions. Every punch matched.</p>}
            </div>
          </Card>
        </BuilderLayout>
      </form>
    </>
  );
}
