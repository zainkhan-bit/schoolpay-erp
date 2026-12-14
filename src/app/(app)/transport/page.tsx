import { Notice } from "@/components/ui/form";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ArrowLink, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { StatCard } from "@/components/ui/stat";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, date, todayISO, nowMs } from "@/lib/format";
import { isOnline, listRoutes, listVehicles, tripsOn } from "@/lib/queries/transport";

export const metadata: Metadata = { title: "Transport · School Pay" };

export default async function TransportHome() {
  const user = await requireSchoolUser(["transport_manager", "school_admin"]);
  const today = todayISO();
  const [routes, vehicles, trips] = await Promise.all([listRoutes(user.schoolId), listVehicles(user.schoolId), tripsOn(user.schoolId, today)]);
  const incidents = await sql<{ id: number; trip_id: number | null; description: string; severity: string; reported_at: string; reg_no: string | null }[]>`
    select i.id, i.trip_id, i.description, i.severity, i.reported_at::text, v.reg_no from trip_incidents i left join vehicles v on v.id = i.vehicle_id where i.school_id = ${user.schoolId} and i.status = 'open' order by i.reported_at desc limit 5`;
  const soon = new Date(nowMs() + 30 * 864e5).toISOString().slice(0, 10);
  const compliance = vehicles.flatMap((v) => ([["Fitness", v.fitness_due], ["Insurance", v.insurance_due], ["Driver licence", v.license_expiry]] as const).filter(([, d]) => d && d <= soon).map(([k, d]) => ({ v: v.reg_no, k, d: d!, expired: d! < today })));
  const riders = routes.reduce((a, r) => a + r.students, 0), seats = routes.reduce((a, r) => a + r.capacity, 0);
  const online = vehicles.filter(isOnline).length;
  return (
    <>
      <PageHeader title="Transport" subtitle={`${routes.length} routes · ${vehicles.length} vehicles · ${riders} students`} actions={<ButtonLink href="/transport/tracking" size="sm">Live tracking</ButtonLink>} />
      {!vehicles.some(isOnline) && <Notice tone="amber">No current verified GPS pings. Use trip attendance and contact the transport office for current location.</Notice>}
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Students on buses" value={riders} note={`${seats} seats · ${seats ? Math.round((100 * riders) / seats) : 0}% full`} />
        <StatCard label="Vehicles online" value={`${online}/${vehicles.length}`} note={`${vehicles.filter((v) => v.status === "maintenance").length} in maintenance`} tone="blue" live />
        <StatCard label="Trips today" value={trips.length} note={`${trips.filter((t) => t.status === "in_progress").length} on the road · ${trips.filter((t) => t.status === "completed").length} done`} tone="amber" />
        <StatCard label="Open incidents" value={incidents.length} note={compliance.length ? `${compliance.length} compliance alerts` : "No compliance alerts"} tone={incidents.length || compliance.some((c) => c.expired) ? "coral" : "brand"} />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="p-6">
          <CardHeader title="Today’s trips" action={<ArrowLink href="/transport/trips">Trip attendance</ArrowLink>} />
          <ul className="mt-4 divide-y divide-line">
            {trips.length === 0 && <li className="py-3 text-[13px] text-muted">No trips scheduled today.</li>}
            {trips.map((t) => (
              <li key={t.id}><Link href={`/transport/trips?trip=${t.id}`} className="flex items-center justify-between gap-3 py-3 text-[13px] hover:text-brand">
                <span><span className="font-bold text-ink">{t.direction === "pickup" ? "Morning" : "Afternoon"} {t.code} · {t.route}</span><span className="block text-[12px] text-muted">{t.reg_no} · {t.boarded + t.dropped}/{t.riders} riders{t.incidents ? ` · ${t.incidents} incident` : ""}</span></span>
                <Badge tone={t.status === "completed" ? "mint" : t.status === "in_progress" ? "blue" : "gray"}>{t.status.replace("_", " ")}</Badge>
              </Link></li>
            ))}
          </ul>
        </Card>
        <div className="space-y-6">
          <Card className="p-6">
            <CardHeader title="Compliance" subtitle="Due within 30 days" />
            <ul className="mt-3 space-y-2 text-[12px]">
              {compliance.length === 0 && <li className="text-muted">All documents valid.</li>}
              {compliance.map((c, i) => <li key={i} className="flex justify-between gap-2"><Link href="/transport/vehicles" className="font-bold text-ink">{c.v} · {c.k}</Link><Badge tone={c.expired ? "coral" : "amber"}>{c.expired ? "Expired" : date(c.d)}</Badge></li>)}
            </ul>
          </Card>
          <Card className="p-6">
            <CardHeader title="Incidents" />
            <ul className="mt-3 space-y-2 text-[12px]">
              {incidents.length === 0 && <li className="text-muted">No open incidents.</li>}
              {incidents.map((i) => <li key={i.id}><Link href={i.trip_id ? `/transport/trips?trip=${i.trip_id}` : "/transport/trips"} className="block"><span className="font-bold text-ink">{i.reg_no} · {i.description}</span> <Badge tone={i.severity === "high" ? "coral" : "amber"}>{i.severity}</Badge> <span className="text-muted">{ago(i.reported_at)}</span></Link></li>)}
            </ul>
          </Card>
          <Card className="p-6">
            <CardHeader title="Routes" action={<ArrowLink href="/transport/routes">Manage</ArrowLink>} />
            <ul className="mt-3 divide-y divide-line text-[12px]">{routes.map((r) => <li key={r.id} className="flex justify-between py-2"><span className="font-bold text-ink">{r.code} · {r.name}</span><span className={r.students > r.capacity ? "font-bold text-[#a23b22]" : "text-muted"}>{r.students}/{r.capacity}</span></li>)}</ul>
          </Card>
        </div>
      </div>
    </>
  );
}
