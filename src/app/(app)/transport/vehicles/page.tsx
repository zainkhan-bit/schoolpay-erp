import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { logMaintenance, saveVehicle } from "@/lib/actions/transport";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, date, todayISO, nowMs } from "@/lib/format";
import { isOnline, listVehicles } from "@/lib/queries/transport";

export const metadata: Metadata = { title: "Vehicles & drivers · School Pay" };
const ERR: Record<string, string> = { reg_no: "Enter a registration like LEA-21-4471.", capacity: "Capacity must be 4–80.", driver_name: "Enter the driver's name.", driver_phone: "Enter the driver's phone.", driver_license: "Enter the licence number.", expired: "An active vehicle can't have an expired licence, insurance or inspection. Set it to maintenance or renew first.", note: "Describe the maintenance." };

export default async function VehiclesPage({ searchParams }: PageProps<"/transport/vehicles">) {
  const user = await requireSchoolUser(["transport_manager", "school_admin"]);
  const sp = await searchParams;
  const [vehicles, routes] = await Promise.all([listVehicles(user.schoolId), sql<{ id: number; code: string; name: string }[]>`select id, code, name from routes where school_id = ${user.schoolId} order by code`]);
  const v = sp.new ? undefined : vehicles.find((x) => x.id === Number(sp.vehicle)) ?? vehicles[0];
  const today = todayISO();
  const history = v ? await sql<{ details: { note: string }; created_at: string }[]>`select details, created_at::text from audit_log where school_id = ${user.schoolId} and action = 'vehicle.maintenance' and entity_id = ${String(v.id)} order by created_at desc limit 6` : [];
  const flag = (d: string | null) => (d ? (d < today ? "coral" : d < new Date(nowMs() + 30 * 864e5).toISOString().slice(0, 10) ? "amber" : "mint") : "gray") as "coral" | "amber" | "mint" | "gray";
  return (
    <>
      <PageHeader title="Vehicles & drivers" subtitle={`${vehicles.length} vehicles · ${vehicles.filter((x) => x.status === "active").length} active`} actions={<ButtonLink href="/transport/vehicles?new=1" size="sm" variant="secondary">Add vehicle</ButtonLink>} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>Vehicle saved.</Notice></div>}
      {sp.logged && <div className="mb-4"><Notice>Maintenance recorded.</Notice></div>}
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {vehicles.map((x) => (
          <a key={x.id} href={`/transport/vehicles?vehicle=${x.id}`} className={`rounded-16 border bg-paper p-5 shadow-card ${x.id === v?.id ? "border-brand" : "border-line"}`}>
            <div className="flex items-center justify-between"><p className="text-[14px] font-bold text-ink">{x.reg_no}</p><Badge tone={x.status === "active" ? "mint" : x.status === "maintenance" ? "amber" : "gray"}>{x.status}</Badge></div>
            <p className="mt-1 text-[12px] text-muted">{x.model} · {x.capacity} seats · {x.route ?? "No route"}</p>
            <p className="mt-1 text-[12px] text-muted">{x.driver_name} · GPS {isOnline(x) ? "online" : x.last_ping_at ? `last seen ${ago(x.last_ping_at)}` : "none"}</p>
          </a>
        ))}
      </div>
      <form action={saveVehicle}>
        {v && <input type="hidden" name="id" value={v.id} />}
        <BuilderLayout
          summary={[["Vehicle", v?.reg_no ?? "New vehicle"], ["Driver", v?.driver_name || "Assigned driver"], ["Capacity", v?.capacity ?? 32], ["Inspection due", v?.fitness_due ? date(v.fitness_due) : "—"]]}
          steps={[{ label: "License expiry", done: flag(v?.license_expiry ?? null) === "mint" }, { label: "Insurance", done: flag(v?.insurance_due ?? null) === "mint" }, { label: "Emergency contact", done: Boolean(v?.emergency_contact) }, { label: "Maintenance history", done: history.length > 0 }]}
          actions={<><ButtonLink href="/transport" variant="secondary">Cancel</ButtonLink>{v && <ButtonLink href={`/transport/vehicles/${v.id}/tracker`} variant="secondary">Tracker setup</ButtonLink>}<Button>Save vehicle</Button></>}
        >
          <Card className="p-6">
            <CardHeader title={v ? `Edit ${v.reg_no}` : "Add vehicle"} subtitle="Review the information before saving." />
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <FormField label="Vehicle registration" name="reg_no"><Input id="reg_no" name="reg_no" defaultValue={v?.reg_no ?? ""} placeholder="LEA-21-4471" required /></FormField>
              <FormField label="Model" name="model"><Input id="model" name="model" defaultValue={v?.model ?? ""} /></FormField>
              <FormField label="Capacity" name="capacity"><Input id="capacity" name="capacity" type="number" defaultValue={v?.capacity ?? 32} /></FormField>
              <FormField label="Route" name="route_id"><Select id="route_id" name="route_id" defaultValue={v?.route_id ?? ""}><option value="">No route</option>{routes.map((r) => <option key={r.id} value={r.id}>{r.code} · {r.name}</option>)}</Select></FormField>
              <FormField label="Status" name="status"><Select id="status" name="status" defaultValue={v?.status ?? "active"}><option value="active">Available</option><option value="maintenance">In maintenance</option><option value="inactive">Retired</option></Select></FormField>
              <FormField label="GPS unit" name="gps_device_id"><Input id="gps_device_id" name="gps_device_id" defaultValue={v?.gps_device_id ?? ""} placeholder="GPS-TK-1005" /></FormField>
              <FormField label="Driver" name="driver_name"><Input id="driver_name" name="driver_name" defaultValue={v?.driver_name ?? ""} required /></FormField>
              <FormField label="Driver phone" name="driver_phone"><Input id="driver_phone" name="driver_phone" defaultValue={v?.driver_phone ?? ""} required /></FormField>
              <FormField label="Driver licence" name="driver_license"><Input id="driver_license" name="driver_license" defaultValue={v?.driver_license ?? ""} required /></FormField>
              <FormField label="Inspection due" name="fitness_due"><Input id="fitness_due" name="fitness_due" type="date" defaultValue={v?.fitness_due ?? ""} /></FormField>
              <FormField label="Insurance due" name="insurance_due"><Input id="insurance_due" name="insurance_due" type="date" defaultValue={v?.insurance_due ?? ""} /></FormField>
              <FormField label="Licence expiry" name="license_expiry"><Input id="license_expiry" name="license_expiry" type="date" defaultValue={v?.license_expiry ?? ""} /></FormField>
              <FormField label="Emergency contact" name="emergency_contact"><Input id="emergency_contact" name="emergency_contact" defaultValue={v?.emergency_contact ?? ""} /></FormField>
            </div>
            {v && <div className="mt-4 flex flex-wrap gap-2 text-[11px]"><Badge tone={flag(v.fitness_due)}>Inspection {v.fitness_due ? date(v.fitness_due) : "—"}</Badge><Badge tone={flag(v.insurance_due)}>Insurance {v.insurance_due ? date(v.insurance_due) : "—"}</Badge><Badge tone={flag(v.license_expiry)}>Licence {v.license_expiry ? date(v.license_expiry) : "—"}</Badge></div>}
          </Card>
        </BuilderLayout>
      </form>
      {v && (
        <Card className="mt-6 p-6">
          <CardHeader title="Maintenance history" />
          <form action={logMaintenance.bind(null, v.id)} className="mt-4 flex gap-2"><Input name="note" aria-label="Maintenance note" placeholder="e.g. Brake pads replaced, oil change" className="flex-1" /><Button variant="secondary">Log maintenance</Button></form>
          <ul className="mt-4 divide-y divide-line text-[12px]">{history.length === 0 ? <li className="py-2 text-muted">No maintenance recorded.</li> : history.map((h, i) => <li key={i} className="flex justify-between py-2"><span className="text-ink">{h.details.note}</span><span className="text-muted">{date(h.created_at)}</span></li>)}</ul>
        </Card>
      )}
    </>
  );
}
