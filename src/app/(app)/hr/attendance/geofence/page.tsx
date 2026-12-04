import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { saveGeofence } from "@/lib/actions/staff-attendance";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getGeofences } from "@/lib/queries/staff-attendance";
import { StaffAttendanceTabs } from "../tabs";

export const metadata: Metadata = { title: "GPS geofence · School Pay" };
const ERR: Record<string, string> = { lat: "Latitude must be between −90 and 90.", lng: "Longitude must be between −180 and 180.", radius: "Radius must be 20–2,000 metres.", campus_id: "Choose a campus." };

export default async function GeofencePage({ searchParams }: PageProps<"/hr/attendance/geofence">) {
  const user = await requireSchoolUser(["hr_officer", "school_admin"]);
  const sp = await searchParams;
  const campuses = await sql<{ id: number; name: string; address: string }[]>`select id, name, address from campuses where school_id = ${user.schoolId} and status = 'active' order by is_main desc, name`;
  const fences = await getGeofences(user.schoolId);
  const campus = campuses.find((c) => c.id === Number(sp.campus)) ?? campuses[0];
  const f = campus ? fences[campus.id] : undefined;
  const lat = f?.lat ?? 31.5204, lng = f?.lng ?? 74.3587, radius = f?.radius ?? 150;
  const d = 0.01;
  const map = `https://www.openstreetmap.org/export/embed.html?bbox=${lng - d},${lat - d},${lng + d},${lat + d}&layer=mapnik&marker=${lat},${lng}`;
  return (
    <>
      <PageHeader title="GPS geofence configuration" subtitle="Configure school coordinates and the permitted attendance radius for QR check-in" />
      <StaffAttendanceTabs current="geofence" />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Please check the form."}</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>Geofence saved. QR scans at this campus now check the staff member’s location.</Notice></div>}
      <div className="mb-4 flex flex-wrap gap-2">{campuses.map((c) => <ButtonLink key={c.id} href={`/hr/attendance/geofence?campus=${c.id}`} size="sm" variant={c.id === campus?.id ? "primary" : "secondary"}>{c.name} {fences[c.id] ? "●" : "○"}</ButtonLink>)}</div>
      {campus && (
        <form action={saveGeofence}>
          <input type="hidden" name="campus_id" value={campus.id} />
          <BuilderLayout
            summary={[["Campus", campus.name], ["Geofence", f ? <Badge key="b">On · {f.radius} m</Badge> : <Badge key="b" tone="gray">Off</Badge>], ["Campuses with geofence", Object.keys(fences).length]]}
            steps={[{ label: "Coordinates", done: Boolean(f) }, { label: "Radius", done: Boolean(f) }, { label: "Privacy notice", done: true }]}
            actions={<SubmitButton>Save geofence</SubmitButton>}
            preview={
              <Card className="p-6">
                <CardHeader title="Location preview" subtitle={`Marker at ${lat.toFixed(5)}, ${lng.toFixed(5)} · radius ${radius} m`} />
                <iframe title="Campus location" src={map} className="mt-4 h-[320px] w-full rounded-12 border border-line" loading="lazy" />
              </Card>
            }
          >
            <Card className="p-6">
              <CardHeader title={campus.name} subtitle={campus.address} />
              <div className="mt-4 grid gap-4 sm:grid-cols-3">
                <FormField label="Latitude" name="lat"><Input id="lat" name="lat" type="number" step="0.000001" min={-90} max={90} required defaultValue={lat} /></FormField>
                <FormField label="Longitude" name="lng"><Input id="lng" name="lng" type="number" step="0.000001" min={-180} max={180} required defaultValue={lng} /></FormField>
                <FormField label="Radius (metres)" name="radius"><Input id="radius" name="radius" type="number" min={20} max={2000} required defaultValue={radius} /></FormField>
                <label className="flex items-center gap-2 text-[12px] font-bold text-ink sm:col-span-3"><input type="checkbox" name="enabled" defaultChecked={Boolean(f) || !Object.keys(fences).length} /> Require staff to be inside this radius when scanning</label>
              </div>
              <p className="mt-4 text-[11px] text-muted">Privacy: location is read only at the moment of a QR scan, used to check the radius and stored with that attendance record. It is never tracked in the background.</p>
            </Card>
          </BuilderLayout>
        </form>
      )}
    </>
  );
}
