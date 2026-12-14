import type { Metadata } from "next";
import Link from "next/link";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, num } from "@/lib/format";
import { mapStaffDevice, registerDevice, removeDevice, removeStaffDeviceMapping, setDeviceStatus } from "./actions";

export const metadata: Metadata = { title: "Biometric devices · School Pay" };
type Dev = { id: number; name: string; serial_no: string; location: string; status: string; enrolled_count: number; verified_import_at: string | null; sync_interval_min: number; open: number };
const ERR: Record<string, string> = { name: "Give the device a name.", serial_no: "Device identifier: 4–24 letters, numbers or dashes.", location: "Choose the campus or location.", consent: "Confirm biometric consent and retention before registering.", duplicate: "A device with this identifier is already registered.", confirm: "Type REMOVE to confirm.", mapping: "Choose an eligible employee and use a person code that is not already mapped." };

export default async function DevicesPage({ searchParams }: PageProps<"/admin/devices">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const devices = await sql<Dev[]>`
    select d.id, d.name, d.serial_no, d.location, d.status, d.enrolled_count, d.verified_import_at::text, d.sync_interval_min,
      (select count(*) from attendance_exceptions x where x.device_id = d.id and x.status = 'open')::int as open
    from biometric_devices d where d.school_id = ${user.schoolId} order by d.id`;
  const removing = Number(sp.remove);
  const mappingDevice = devices.find(d => d.id === Number(sp.map));
  const staff = mappingDevice ? await sql<{ id: number; name: string; employee_no: string }[]>`
    select id, name, employee_no from employees where school_id = ${user.schoolId} and status = 'active' order by name` : [];
  const mappings = mappingDevice ? await sql<{ person_code: string; name: string }[]>`
    select m.person_code, e.name from biometric_staff_links m join employees e on e.id = m.employee_id
    where m.device_id = ${mappingDevice.id} and e.school_id = ${user.schoolId} order by e.name, m.person_code` : [];
  return (
    <>
      <PageHeader title="Biometric devices" subtitle={`${devices.filter((d) => d.status === "online").length} of ${devices.length} online · ${num(devices.reduce((a, d) => a + d.enrolled_count, 0))} enrolled`} actions={<ButtonLink href="/admin/attendance/exceptions" variant="secondary" size="sm">Sync & exceptions</ButtonLink>} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      {sp.registered && <div className="mb-4"><Notice>Device registered. Attendance import requires a configured connector.</Notice></div>}
      <Notice tone="blue">Connect a supported bridge to receive verified imports. Manual and QR attendance are available.</Notice>
      {sp.removed && <div className="mb-4"><Notice>Device removed.</Notice></div>}

      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {devices.map((d) => (
          <Card key={d.id} className="p-5">
            <div className="flex items-start justify-between gap-2"><div><p className="text-[14px] font-bold text-ink">{d.name}</p><p className="text-[11px] text-muted">{d.serial_no} · {d.location}</p></div><Badge tone={d.status === "online" ? "mint" : d.status === "offline" ? "amber" : "coral"}>Registered</Badge></div>
            <dl className="mt-4 space-y-1 text-[12px]">
              <div className="flex justify-between"><dt className="text-muted">Enrolled</dt><dd className="font-bold">{num(d.enrolled_count)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Last verified import</dt><dd className="font-bold">{d.verified_import_at ? ago(d.verified_import_at) : "None"}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Interval</dt><dd className="font-bold">{d.sync_interval_min} min</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Open exceptions</dt><dd className="font-bold">{d.open ? <Link href={`/admin/attendance/exceptions?device=${d.id}`} className="text-[#a23b22] underline">{d.open}</Link> : 0}</dd></div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              <ButtonLink href={`/admin/devices?map=${d.id}#staff-mappings`} size="sm">Staff mappings</ButtonLink>
              {d.status === "online" && <form action={setDeviceStatus.bind(null, d.id, "offline")}><Button size="sm" variant="secondary">Take offline</Button></form>}
              <Link href={`/admin/devices?remove=${d.id}`} className="inline-flex h-8 items-center px-2 text-[11px] font-bold text-[#a23b22]">Remove</Link>
            </div>
            {removing === d.id && (
              <form action={removeDevice.bind(null, d.id)} className="mt-3 space-y-2 rounded-12 bg-coral-soft p-3">
                <p className="text-[11px] text-[#a23b22]">Punch history is kept. Type REMOVE to confirm.</p>
                <Input name="confirm" aria-label="Type REMOVE" className="h-8" /><Button size="sm" variant="danger">Remove device</Button>
              </form>
            )}
          </Card>
        ))}
      </div>

      {mappingDevice && <Card id="staff-mappings" className="mb-6 p-6">
        <CardHeader title={`Staff mappings · ${mappingDevice.name}`} subtitle="Link a terminal person code to the employee whose punches it represents." />
        {sp.mapped && <Notice>Staff mapping saved.</Notice>}
        <form action={mapStaffDevice.bind(null, mappingDevice.id)} className="my-4 grid items-end gap-4 sm:grid-cols-3">
          <FormField label="Terminal person code" name="person"><Input id="person" name="person" maxLength={80} required /></FormField>
          <FormField label="Employee" name="employee"><Select id="employee" name="employee" defaultValue="" required>
            <option value="" disabled>Select employee</option>
            {staff.map(e => <option key={e.id} value={e.id}>{e.name} · {e.employee_no}</option>)}
          </Select></FormField>
          <Button type="submit">Save mapping</Button>
        </form>
        {mappings.length ? <ul className="divide-y divide-line">{mappings.map(m => <li key={m.person_code} className="flex items-center justify-between gap-4 py-2">
          <span>{m.name} · {m.person_code}</span>
          <form action={removeStaffDeviceMapping.bind(null, mappingDevice.id)}>
            <input type="hidden" name="person" value={m.person_code} />
            <Button size="sm" variant="secondary">Unlink</Button>
          </form>
        </li>)}</ul> : <p className="text-sm text-muted">No staff mappings for this terminal.</p>}
      </Card>}
      <form action={registerDevice}>
        <BuilderLayout
          summary={[["Devices", devices.length], ["Verified connections", devices.filter(d => d.verified_import_at).length], ["Default interval", "5 minutes"]]}
          steps={[{ label: "Connection test", done: false }, { label: "Last sync", done: false }, { label: "Consent & retention", done: false }, { label: "Manual fallback", done: true }]}
          actions={<><ButtonLink href="/admin/attendance" variant="secondary">Cancel</ButtonLink><Button type="submit">Register device</Button></>}
        >
          <Card className="p-6">
            <CardHeader title="Register a device" subtitle="Save a device identifier for future connector setup" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Device name" name="name"><Input id="name" name="name" placeholder="Main gate terminal" required /></FormField>
              <FormField label="Device identifier" name="serial_no"><Input id="serial_no" name="serial_no" placeholder="BIO-001" required /></FormField>
              <FormField label="Campus" name="location"><Input id="location" name="location" defaultValue="Main campus" required /></FormField>
              <FormField label="Sync interval" name="sync_interval_min"><Select id="sync_interval_min" name="sync_interval_min" defaultValue="5"><option value="1">1 minute</option><option value="5">5 minutes</option><option value="15">15 minutes</option><option value="30">30 minutes</option></Select></FormField>
              <label className="flex items-start gap-2 text-[12px] text-muted sm:col-span-2"><input type="checkbox" name="consent" className="mt-[2px]" /> Parents and staff have consented to biometric attendance. Templates stay on the device; only punch times are stored, for this academic year.</label>
            </div>
          </Card>
        </BuilderLayout>
      </form>
    </>
  );
}
