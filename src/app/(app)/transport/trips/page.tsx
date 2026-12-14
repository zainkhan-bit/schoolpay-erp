import type { Metadata } from "next";
import Link from "next/link";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { completeTrip, reportIncident, resolveIncident, saveBoarding, scheduleToday, startTrip } from "@/lib/actions/transport";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { time, todayISO } from "@/lib/format";
import { tripsOn } from "@/lib/queries/transport";

export const metadata: Metadata = { title: "Trip attendance & incidents · School Pay" };
const ERR: Record<string, string> = { not_started: "Start the trip before marking boarding.", incident: "Describe the incident (at least 5 characters).", not_dropped: "Some students are still marked as boarded. Mark them dropped before completing the trip." };

export default async function Trips({ searchParams }: PageProps<"/transport/trips">) {
  const user = await requireSchoolUser(["transport_manager", "school_admin"]);
  const sp = await searchParams;
  const today = todayISO();
  const trips = await tripsOn(user.schoolId, today);
  const t = trips.find((x) => x.id === Number(sp.trip)) ?? trips.find((x) => x.status === "in_progress") ?? trips[0];
  const riders = t ? await sql<{ id: number; full_name: string; admission_no: string; stop: string | null; status: string | null; note: string | null; at: string | null }[]>`
    select s.id, s.full_name, s.admission_no, st.name as stop, b.status, b.note, b.at::text
    from transport_assignments a join students s on s.id = a.student_id left join route_stops st on st.id = a.stop_id
    left join trip_boardings b on b.trip_id = ${t.id} and b.student_id = s.id
    where a.route_id = ${t.route_id} and s.status = 'active' order by st.sort nulls last, s.full_name` : [];
  const incidents = t ? await sql<{ id: number; kind: string; severity: string; description: string; status: string; reported_at: string }[]>`select id, kind, severity, description, status, reported_at::text from trip_incidents where trip_id = ${t.id} order by reported_at desc` : [];
  const absentToday = t?.direction === "drop" ? new Set((await sql<{ student_id: number }[]>`select student_id from attendance where on_date = ${today} and status = 'absent' and school_id = ${user.schoolId}`).map((r) => r.student_id)) : new Set<number>();
  const def = (s: (typeof riders)[number]) => s.status ?? (absentToday.has(s.id) ? "absent" : "");
  return (
    <>
      <PageHeader title="Trip attendance & incidents" subtitle={`${trips.length} trips today`} actions={<><form action={scheduleToday}><Button size="sm" variant="secondary">Schedule today’s trips</Button></form>{t && <ButtonLink href={`/transport/trips/export?trip=${t.id}`} prefetch={false} size="sm" variant="secondary">Export trip log</ButtonLink>}</>} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>Boarding saved. Guardians were notified.</Notice></div>}
      {sp.reported && <div className="mb-4"><Notice>Incident reported.</Notice></div>}
      {sp.completed && <div className="mb-4"><Notice>Trip completed.</Notice></div>}
      {sp.scheduled && <div className="mb-4"><Notice>{sp.scheduled === "0" ? "All of today’s trips are already scheduled." : `${sp.scheduled} trips scheduled.`}</Notice></div>}
      <div className="mb-4 flex flex-wrap gap-2">{trips.map((x) => <ButtonLink key={x.id} href={`/transport/trips?trip=${x.id}`} size="sm" variant={x.id === t?.id ? "primary" : "secondary"}>{x.direction === "pickup" ? "Morning" : "Afternoon"} {x.code} · {x.status.replace("_", " ")}</ButtonLink>)}</div>
      {!t ? <Notice tone="amber">No trips today. Schedule them from the active vehicles.</Notice> : (
        <>
          <form action={saveBoarding.bind(null, t.id)}>
            <BuilderLayout
              summary={[["Trip", `${t.direction === "pickup" ? "Morning" : "Afternoon"} ${t.route}`], ["Vehicle", t.reg_no], ["Status", t.status.replace("_", " ")], ["Boarded", `${t.boarded + t.dropped}/${t.riders}`]]}
              steps={[{ label: "Confirm drop-off", done: t.status === "completed" }, { label: "Report incident", done: incidents.length > 0 }, { label: "Notify guardian", done: t.boarded + t.dropped > 0 }, { label: "Export trip log", done: false }]}
              actions={<>{t.status === "scheduled" && <Button formAction={startTrip.bind(null, t.id)} variant="secondary">Start trip</Button>}{t.status === "in_progress" && <Button formAction={completeTrip.bind(null, t.id)} variant="secondary">Complete trip</Button>}<Button disabled={t.status === "scheduled"}>Save trip</Button></>}
            >
              <Card className="p-6">
                <CardHeader title="Boarding register" subtitle={t.started_at ? `Started ${time(t.started_at)}${t.ended_at ? ` · ended ${time(t.ended_at)}` : ""}` : "Not started"} />
                <ul className="mt-4 divide-y divide-line">
                  {riders.map((s) => (
                    <li key={s.id} className="grid grid-cols-[1.3fr_1fr_1fr] items-center gap-3 py-2 text-[12px]">
                      <span><span className="block font-bold text-ink">{s.full_name}</span><span className="text-muted">{s.admission_no} · {s.stop ?? "—"}{s.at && s.status ? ` · ${time(s.at)}` : ""}</span></span>
                      <Select name={`b_${s.id}`} aria-label={`Boarding status for ${s.full_name}`} defaultValue={def(s)} className="h-9" disabled={t.status === "scheduled"}>
                        <option value="">Not marked</option><option value="boarded">Boarded</option>{t.direction === "drop" || s.status === "dropped" ? <option value="dropped">Dropped off</option> : null}<option value="absent">Absent</option>
                      </Select>
                      <Input name={`n_${s.id}`} aria-label={`Note for ${s.full_name}`} defaultValue={s.note ?? ""} placeholder="Note (optional)" className="h-9" disabled={t.status === "scheduled"} />
                    </li>
                  ))}
                </ul>
              </Card>
            </BuilderLayout>
          </form>
          <div className="mt-6 grid gap-6 xl:grid-cols-2">
            <Card className="p-6">
              <CardHeader title="Report incident" />
              <form action={reportIncident.bind(null, t.id)} className="mt-4 grid gap-3 sm:grid-cols-2">
                <FormField label="Incident type" name="kind"><Select id="kind" name="kind"><option value="delay">Delay</option><option value="breakdown">Breakdown</option><option value="accident">Accident</option><option value="behaviour">Behaviour</option><option value="medical">Medical</option><option value="other">Other</option></Select></FormField>
                <FormField label="Severity" name="severity"><Select id="severity" name="severity"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></Select></FormField>
                <div className="sm:col-span-2"><FormField label="Notes" name="description"><Input id="description" name="description" placeholder="e.g. Heavy traffic on Ferozepur Road, 15 minutes late" /></FormField></div>
                <label className="flex items-center gap-2 text-[12px] text-muted sm:col-span-2"><input type="checkbox" name="notify" defaultChecked /> Notify guardians on this route</label>
                <div className="sm:col-span-2"><Button variant="secondary">Report incident</Button></div>
              </form>
            </Card>
            <Card className="p-6">
              <CardHeader title="Incidents on this trip" />
              <ul className="mt-4 divide-y divide-line text-[12px]">
                {incidents.length === 0 && <li className="py-2 text-muted">None reported.</li>}
                {incidents.map((i) => <li key={i.id} className="flex items-center justify-between gap-2 py-2"><span><span className="font-bold capitalize text-ink">{i.kind}</span> · {i.description} <span className="text-muted">· {time(i.reported_at)}</span></span><span className="flex items-center gap-2"><Badge tone={i.status === "resolved" ? "mint" : i.severity === "high" ? "coral" : "amber"}>{i.status === "resolved" ? "resolved" : i.severity}</Badge>{i.status === "open" && <form action={resolveIncident.bind(null, i.id, t.id)}><Button size="sm" variant="ghost">Resolve</Button></form>}</span></li>)}
              </ul>
              <p className="mt-3 text-[11px] text-muted"><Link href="/transport/tracking" className="font-bold text-brand">Open transport tracking</Link></p>
            </Card>
          </div>
        </>
      )}
    </>
  );
}
