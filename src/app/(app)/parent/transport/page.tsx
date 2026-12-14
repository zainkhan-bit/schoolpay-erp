import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { ChildSwitcher } from "@/components/features/family-page";
import { RouteMap } from "@/components/features/route-map";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty";
import { Field, FieldGrid } from "@/components/ui/field";
import { Notice } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, time, todayISO } from "@/lib/format";
import { resolveChild } from "@/lib/queries/family";
import { isOnline, listRoutes, tripsOn } from "@/lib/queries/transport";

export const metadata: Metadata = { title: "Transport tracking · School Pay" };

export default async function ParentTransport({ searchParams }: PageProps<"/parent/transport">) {
  const user = await requireSchoolUser(["parent"]);
  const { children, child } = await resolveChild(user, (await searchParams).child);
  const [a] = await sql<{ route_id: number; stop: string; pickup_time: string; drop_stop: string | null; consent: boolean }[]>`
    select ta.route_id, rs.name as stop, to_char(rs.pickup_time, 'HH24:MI') as pickup_time, ds.name as drop_stop, ta.consent
    from transport_assignments ta join route_stops rs on rs.id = ta.stop_id left join route_stops ds on ds.id = ta.drop_stop_id where ta.student_id = ${child.id}`;
  const header = <PageHeader title="Transport tracking" subtitle={`View your child’s authorised transport updates · ${child.full_name}`} />;
  if (!a) return <>{header}<ChildSwitcher kids={children} current={child.id} base="/parent/transport" /><Card className="p-6"><EmptyState title="Not using school transport" body="Contact the transport office to request a seat on a route." action={<ButtonLink href="/inbox" variant="secondary">Message the school</ButtonLink>} /></Card></>;
  const [routes, trips, [v], [contact]] = await Promise.all([
    listRoutes(user.schoolId),
    tripsOn(user.schoolId, todayISO()),
    sql<{ reg_no: string; driver_name: string; driver_phone: string; status: string; gps_device_id: string; last_ping_at: string | null; verified_ping_at: string | null; last_speed: number | null }[]>`
      select reg_no, driver_name, driver_phone, status, gps_device_id, last_ping_at::text, verified_ping_at::text, last_speed from vehicles where route_id = ${a.route_id} order by status = 'active' desc limit 1`,
    sql<{ phone: string | null }[]>`select phone from schools where id = ${user.schoolId}`,
  ]);
  const route = routes.find((r) => r.id === a.route_id)!;
  const trip = trips.find((t) => t.route_id === route.id && t.status === "in_progress") ?? [...trips].reverse().find((t) => t.route_id === route.id);
  const [board] = trip ? await sql<{ status: string; at: string }[]>`select status, at::text from trip_boardings where trip_id = ${trip.id} and student_id = ${child.id}` : [];
  const online = v && a.consent ? isOnline(v) : false;
  const path = trip?.direction === "drop" ? [...route.stops].reverse() : route.stops;
  const passed = trip ? (trip.status === "completed" ? path.length : 0) : 0;
  const stops = path.map((s, i) => ({ ...s, state: (i < passed ? "departed" : i === passed ? "next" : "upcoming") as "departed" | "next" | "upcoming" }));
  const status = !trip ? "No trip running" : trip.status === "in_progress" ? (online ? "On route" : "On route · GPS delayed") : trip.status === "completed" ? "Arrived" : "Scheduled";
  const delayed = trip?.status === "in_progress" && !online;

  return (
    <>
      {header}
      <div className="mb-4"><Notice tone="amber">Live GPS is not connected. Route progress may be simulated or outdated.</Notice></div>
      <ChildSwitcher kids={children} current={child.id} base="/parent/transport" />
      {delayed && <div className="mb-4"><Notice tone="amber">Verified GPS updates are unavailable. Contact the school transport office for the latest location.</Notice></div>}
      {!a.consent && <div className="mb-4"><Notice tone="amber">Transport consent is not on file. Please sign the consent form at the school office.</Notice></div>}
      <BuilderLayout
        summary={[["Last updated", a.consent && v?.verified_ping_at ? ago(v.verified_ping_at) : "No verified GPS data"], ["School contact", contact?.phone ?? "Front office"], ["Driver", v ? `${v.driver_name} · ${v.driver_phone}` : "—"]]}
        steps={[
          { label: "Last updated time", done: !!v?.last_ping_at && online },
          { label: "School contact", done: !!contact?.phone },
          { label: `Pickup confirmation${board ? ` · ${board.status} ${time(board.at)}` : ""}`, done: board?.status === "boarded" || board?.status === "dropped" },
          { label: delayed ? "Verified GPS unavailable" : "Trip status recorded", done: !delayed },
        ]}
        actions={<><ButtonLink href="/parent" variant="secondary">Back</ButtonLink><ButtonLink href={`/parent/transport?child=${child.id}`}>Refresh location</ButtonLink></>}
      >
        <Card className="p-6">
          <CardHeader title="Details" subtitle={online ? "Verified GPS ping and the transport team’s boarding records" : "Boarding records are available. There is no current verified GPS ping."} />
          <div className="mt-4"><FieldGrid>
            <Field label="Child" value={child.full_name} />
            <Field label="Route" value={`${route.code} · ${route.name}`} />
            <Field label="Pickup" value={`${a.pickup_time} · ${a.stop}`} />
            <Field label="Drop-off" value={a.drop_stop ?? a.stop} />
            <Field label="Vehicle status" value={<span className="inline-flex items-center gap-2">{status}{board && <StatusBadge status={board.status} />}</span>} />
            <Field label="Vehicle" value={v ? `${v.reg_no}${v.last_speed && online ? ` · ${v.last_speed} km/h` : ""}` : "Not assigned"} />
          </FieldGrid></div>
        </Card>
        <Card className="p-6">
          <CardHeader title="Route progress" subtitle={trip ? `${trip.direction === "drop" ? "Afternoon drop" : "Morning pickup"} · ${status}` : "No trip today yet"} />
          <div className="mt-4"><RouteMap stops={stops} online={online} end={trip?.direction === "drop" ? null : "Main campus"} progress={trip?.status === "completed" ? 1 : null} busLabel={v?.reg_no} /></div>
        </Card>
      </BuilderLayout>
    </>
  );
}
