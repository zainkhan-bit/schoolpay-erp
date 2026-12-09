import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { RouteMap } from "@/components/features/route-map";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { ago, time, todayISO, nowMs } from "@/lib/format";
import { isOnline, listRoutes, listVehicles, simulateGps, tripsOn } from "@/lib/queries/transport";

export const metadata: Metadata = { title: "Transport tracking · School Pay" };

export default async function Tracking({ searchParams }: PageProps<"/transport/tracking">) {
  const user = await requireSchoolUser(["transport_manager", "school_admin"]);
  const sp = await searchParams;
  await simulateGps(user.schoolId);
  const [vehicles, routes, trips] = await Promise.all([listVehicles(user.schoolId), listRoutes(user.schoolId), tripsOn(user.schoolId, todayISO())]);
  const v = vehicles.find((x) => x.id === Number(sp.vehicle)) ?? vehicles.find((x) => trips.some((t) => t.vehicle_id === x.id && t.status === "in_progress")) ?? vehicles[0];
  if (!v) return <><PageHeader title="Transport tracking" /><Notice tone="amber">Add a vehicle first.</Notice></>;
  const route = routes.find((r) => r.id === v.route_id);
  const trip = trips.find((t) => t.vehicle_id === v.id && t.status === "in_progress") ?? trips.find((t) => t.vehicle_id === v.id);
  const online = isOnline(v);
  const path = route ? (trip?.direction === "drop" ? [...route.stops].reverse() : route.stops) : [];
  const passed = trip ? (trip.status === "completed" ? path.length : Math.floor(trip.progress * Math.max(1, path.length - 1)) + 1) : 0;
  const stops = path.map((s, i) => ({ ...s, state: (i < passed ? "departed" : i === passed ? "next" : "upcoming") as "departed" | "next" | "upcoming" }));
  const delayed = vehicles.filter((x) => x.status === "active" && x.gps_device_id && !isOnline(x));
  return (
    <>
      <PageHeader title="Transport tracking" subtitle="Live GPS is not connected" />
      <div className="mb-4"><Notice tone="amber">Positions and progress may be simulated or outdated. Do not use this screen for live vehicle tracking.</Notice></div>
      {!online && <div className="mb-4"><Notice tone="amber">Offline fallback: showing the last known position{v.last_ping_at ? ` from ${ago(v.last_ping_at)}` : ""}.</Notice></div>}
      <div className="mb-4 flex flex-wrap gap-2">
        {vehicles.map((x) => <ButtonLink key={x.id} href={`/transport/tracking?vehicle=${x.id}`} size="sm" variant={x.id === v.id ? "primary" : "secondary"}>{x.reg_no} {isOnline(x) ? "●" : "○"}</ButtonLink>)}
      </div>
      <BuilderLayout
        summary={[["Vehicle", v.reg_no], ["Route", route ? `${route.code} · ${route.name}` : "—"], ["Last update", v.last_ping_at ? time(v.last_ping_at) : "—"], ["Tracking status", online ? "Online" : "Offline"]]}
        steps={[{ label: "Location consent", done: true }, { label: "Route progress", done: trip?.status === "completed" }, { label: "Delayed vehicle alerts", done: delayed.length === 0 }, { label: "Last known position", done: Boolean(v.last_ping_at) }]}
        actions={<><ButtonLink href="/transport" variant="secondary">Cancel</ButtonLink><ButtonLink href={`/transport/tracking?vehicle=${v.id}&t=${nowMs()}`}>Refresh tracking</ButtonLink></>}
      >
        <Card className="p-6">
          <CardHeader title={`Vehicle ${v.reg_no}`} subtitle={`${online ? "Online" : "Offline"} · updated ${v.last_ping_at ? time(v.last_ping_at) : "never"}${trip ? ` · ${trip.direction === "pickup" ? "School-bound" : "Home-bound"}` : ""}`} action={<Badge tone={online ? "mint" : "gray"}>{online ? `${v.last_speed ?? 0} km/h` : "Offline"}</Badge>} />
          <div className="mt-4"><RouteMap stops={stops} online={online} end={trip?.direction === "drop" ? null : "Main campus"} progress={trip ? (trip.direction === "drop" ? trip.progress * (path.length - 1) / Math.max(1, path.length - 1) : (trip.progress * (path.length - 1)) / path.length) : null} busLabel={v.reg_no} /></div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[12px]">
            <span className="text-muted">{trip ? `${trip.boarded + trip.dropped} / ${v.capacity} seats · ${Math.round(trip.progress * 100)}% of route` : "No trip today"}</span>
            <a href={`tel:${v.driver_phone.replace(/\s/g, "")}`} className="font-bold text-brand">Contact driver · {v.driver_name}</a>
          </div>
        </Card>
      </BuilderLayout>
    </>
  );
}
