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
import { registerDevice, removeDevice, setDeviceStatus, syncDevice } from "./actions";

export const metadata: Metadata = { title: "Biometric devices · School Pay" };
type Dev = { id: number; name: string; serial_no: string; location: string; status: string; enrolled_count: number; last_sync_at: string | null; sync_interval_min: number; open: number };
const ERR: Record<string, string> = { name: "Give the device a name.", serial_no: "Device identifier: 4–24 letters, numbers or dashes.", location: "Choose the campus or location.", consent: "Confirm biometric consent and retention before registering.", duplicate: "A device with this identifier is already registered.", confirm: "Type REMOVE to confirm." };

export default async function DevicesPage({ searchParams }: PageProps<"/admin/devices">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const devices = await sql<Dev[]>`
    select d.id, d.name, d.serial_no, d.location, d.status, d.enrolled_count, d.last_sync_at::text, d.sync_interval_min,
      (select count(*) from attendance_exceptions x where x.device_id = d.id and x.status = 'open')::int as open
    from biometric_devices d where d.school_id = ${user.schoolId} order by d.id`;
  const removing = Number(sp.remove);
  return (
    <>
      <PageHeader title="Biometric devices" subtitle={`${devices.filter((d) => d.status === "online").length} of ${devices.length} online · ${num(devices.reduce((a, d) => a + d.enrolled_count, 0))} enrolled`} actions={<ButtonLink href="/admin/attendance/exceptions" variant="secondary" size="sm">Sync & exceptions</ButtonLink>} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      {sp.registered && <div className="mb-4"><Notice>Device registered. Run a connection test to bring it online.</Notice></div>}
      {sp.synced && <div className="mb-4"><Notice>Sync complete. Punches imported and offline exceptions cleared.</Notice></div>}
      {sp.failed && <div className="mb-4"><Notice tone="coral">The device did not respond. Check power and network; manual attendance remains available.</Notice></div>}
      {sp.removed && <div className="mb-4"><Notice>Device removed.</Notice></div>}

      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {devices.map((d) => (
          <Card key={d.id} className="p-5">
            <div className="flex items-start justify-between gap-2"><div><p className="text-[14px] font-bold text-ink">{d.name}</p><p className="text-[11px] text-muted">{d.serial_no} · {d.location}</p></div><Badge tone={d.status === "online" ? "mint" : d.status === "offline" ? "amber" : "coral"}>{d.status}</Badge></div>
            <dl className="mt-4 space-y-1 text-[12px]">
              <div className="flex justify-between"><dt className="text-muted">Enrolled</dt><dd className="font-bold">{num(d.enrolled_count)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Last sync</dt><dd className="font-bold">{d.last_sync_at ? ago(d.last_sync_at) : "Never"}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Interval</dt><dd className="font-bold">{d.sync_interval_min} min</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Open exceptions</dt><dd className="font-bold">{d.open ? <Link href={`/admin/attendance/exceptions?device=${d.id}`} className="text-[#a23b22] underline">{d.open}</Link> : 0}</dd></div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              <form action={syncDevice.bind(null, d.id)}><Button size="sm">{d.last_sync_at ? "Sync now" : "Connection test"}</Button></form>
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

      <form action={registerDevice}>
        <BuilderLayout
          summary={[["Devices", devices.length], ["Online", devices.filter((d) => d.status === "online").length], ["Default interval", "5 minutes"]]}
          steps={[{ label: "Connection test", done: false }, { label: "Last sync", done: false }, { label: "Consent & retention", done: false }, { label: "Manual fallback", done: true }]}
          actions={<><ButtonLink href="/admin/attendance" variant="secondary">Cancel</ButtonLink><Button type="submit">Register device</Button></>}
        >
          <Card className="p-6">
            <CardHeader title="Register a device" subtitle="ZKTeco and compatible fingerprint or face terminals" />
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
