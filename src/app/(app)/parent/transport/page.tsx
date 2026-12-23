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
import { familyText } from "@/lib/family-language";
import { time, todayISO } from "@/lib/format";
import { resolveChild } from "@/lib/queries/family";
import { isOnline, listRoutes, tripsOn } from "@/lib/queries/transport";

export const metadata: Metadata = { title: "Transport tracking · School Pay" };

export default async function ParentTransport({ searchParams }: PageProps<"/parent/transport">) {
  const user = await requireSchoolUser(["parent"]);
  const { t, ago, state } = familyText(user.locale);
  const { children, child } = await resolveChild(user, (await searchParams).child);
  const [a] = await sql<{ route_id: number; stop: string; pickup_time: string; drop_stop: string | null; consent: boolean }[]>`
    select ta.route_id, rs.name as stop, to_char(rs.pickup_time, 'HH24:MI') as pickup_time, ds.name as drop_stop, ta.consent
    from transport_assignments ta join route_stops rs on rs.id = ta.stop_id left join route_stops ds on ds.id = ta.drop_stop_id where ta.student_id = ${child.id}`;
  const header = <PageHeader title={t("Transport tracking")} subtitle={t("View your child’s authorised transport updates · {child}", { child: child.full_name })} />;
  if (!a) return <>{header}<ChildSwitcher t={t} kids={children} current={child.id} base="/parent/transport" /><Card className="p-6"><EmptyState title={t("Not using school transport")} body={t("Contact the transport office to request a seat on a route.")} action={<ButtonLink href="/inbox" variant="secondary">{t("Message the school")}</ButtonLink>} /></Card></>;
  const [routes, trips, [v], [contact]] = await Promise.all([
    listRoutes(user.schoolId),
    tripsOn(user.schoolId, todayISO()),
    sql<{ reg_no: string; driver_name: string; driver_phone: string; status: string; gps_device_id: string; last_ping_at: string | null; verified_ping_at: string | null; last_speed: number | null }[]>`
      select reg_no, driver_name, driver_phone, status, gps_device_id, last_ping_at::text, verified_ping_at::text, last_speed from vehicles where route_id = ${a.route_id} order by status = 'active' desc limit 1`,
    sql<{ phone: string | null }[]>`select phone from schools where id = ${user.schoolId}`,
  ]);
  const route = routes.find((r) => r.id === a.route_id)!;
  const trip = trips.find((x) => x.route_id === route.id && x.status === "in_progress") ?? [...trips].reverse().find((x) => x.route_id === route.id);
  const [board] = trip ? await sql<{ status: string; at: string }[]>`select status, at::text from trip_boardings where trip_id = ${trip.id} and student_id = ${child.id}` : [];
  const online = v && a.consent ? isOnline(v) : false;
  const path = trip?.direction === "drop" ? [...route.stops].reverse() : route.stops;
  const passed = trip ? (trip.status === "completed" ? path.length : 0) : 0;
  const stops = path.map((s, i) => ({ ...s, state: (i < passed ? "departed" : i === passed ? "next" : "upcoming") as "departed" | "next" | "upcoming" }));
  const status = !trip ? t("No trip running") : trip.status === "in_progress" ? (online ? t("On route") : t("On route · GPS delayed")) : trip.status === "completed" ? t("Arrived") : t("Scheduled");
  const delayed = trip?.status === "in_progress" && !online;

  return (
    <>
      {header}
      <div className="mb-4"><Notice tone="amber">{t("Live GPS is not connected. Route progress may be simulated or outdated.")}</Notice></div>
      <ChildSwitcher t={t} kids={children} current={child.id} base="/parent/transport" />
      {delayed && <div className="mb-4"><Notice tone="amber">{t("Verified GPS updates are unavailable. Contact the school transport office for the latest location.")}</Notice></div>}
      {!a.consent && <div className="mb-4"><Notice tone="amber">{t("Transport consent is not on file. Please sign the consent form at the school office.")}</Notice></div>}
      <BuilderLayout t={t}
        summary={[[t("Last updated"), a.consent && v?.verified_ping_at ? ago(v.verified_ping_at) : t("No verified GPS data")], [t("School contact"), contact?.phone ? <bdi key="phone" dir="ltr">{contact.phone}</bdi> : t("Front office")], [t("Driver"), v ? <>{v.driver_name} · <bdi dir="ltr">{v.driver_phone}</bdi></> : "—"]]}
        steps={[
          { label: t("Last updated time"), done: !!v?.last_ping_at && online },
          { label: t("School contact"), done: !!contact?.phone },
          { label: `${t("Pickup confirmation")}${board ? ` · ${state(board.status)} ${time(board.at)}` : ""}`, done: board?.status === "boarded" || board?.status === "dropped" },
          { label: delayed ? t("Verified GPS unavailable") : t("Trip status recorded"), done: !delayed },
        ]}
        actions={<><ButtonLink href="/parent" variant="secondary">{t("Back")}</ButtonLink><ButtonLink href={`/parent/transport?child=${child.id}`}>{t("Refresh location")}</ButtonLink></>}
      >
        <Card className="p-6">
          <CardHeader title={t("Details")} subtitle={online ? t("Verified GPS ping and the transport team’s boarding records") : t("Boarding records are available. There is no current verified GPS ping.")} />
          <div className="mt-4"><FieldGrid>
            <Field label={t("Child")} value={child.full_name} />
            <Field label={t("Route")} value={`${route.code} · ${route.name}`} />
            <Field label={t("Pickup")} value={`${a.pickup_time} · ${a.stop}`} />
            <Field label={t("Drop-off")} value={a.drop_stop ?? a.stop} />
            <Field label={t("Vehicle status")} value={<span className="inline-flex items-center gap-2">{status}{board && <StatusBadge status={board.status} label={state(board.status)} />}</span>} />
            <Field label={t("Vehicle")} value={v ? `${v.reg_no}${v.last_speed && online ? ` · ${t("{n} km/h", { n: v.last_speed })}` : ""}` : t("Not assigned")} />
          </FieldGrid></div>
        </Card>
        <Card className="p-6">
          <CardHeader title={t("Route progress")} subtitle={trip ? `${trip.direction === "drop" ? t("Afternoon drop") : t("Morning pickup")} · ${status}` : t("No trip today yet")} />
          <div className="mt-4"><RouteMap t={t} stops={stops} online={online} end={trip?.direction === "drop" ? null : t("Main campus")} progress={trip?.status === "completed" ? 1 : null} busLabel={v?.reg_no} /></div>
        </Card>
      </BuilderLayout>
    </>
  );
}
