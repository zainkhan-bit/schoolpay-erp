"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "../auth";
import { requirePermission } from "../permissions";
import { sql } from "../db";
import { todayISO } from "../format";

const TM = () => requireSchoolUser(["transport_manager", "school_admin"]);
const err = (path: string, e: z.ZodError) => redirect(`${path}${path.includes("?") ? "&" : "?"}error=${String(e.issues[0]?.path[0] ?? "form")}`);

async function ownRoute(schoolId: number, id: number) {
  const [r] = await sql<{ id: number; name: string }[]>`select id, name from routes where id = ${id} and school_id = ${schoolId}`;
  if (!r) redirect("/transport/routes");
  return r;
}

async function notifyRoute(routeId: number, title: string, body: string) {
  await sql`insert into notifications (user_id, title, body, link)
    select distinct g.user_id, ${title}, ${body}, '/parent/transport' from transport_assignments a join students s on s.id = a.student_id join guardians g on g.id = s.guardian_id
    where a.route_id = ${routeId} and g.user_id is not null and s.status = 'active'`;
}

// ── Routes & stops ──────────────────────────────────────────────────────
export async function saveRoute(form: FormData) {
  const user = await TM();
  await requirePermission(user, "transport.manage");
  const id = Number(form.get("id")) || null;
  const d = z.object({ code: z.string().trim().regex(/^[A-Z0-9-]{2,10}$/i), name: z.string().trim().min(3).max(60), monthly_fee: z.coerce.number().min(0).max(100000) }).safeParse(Object.fromEntries(form));
  if (!d.success) err(`/transport/routes${id ? `?route=${id}` : "?new=1"}`, d.error);
  const [dup] = await sql`select 1 from routes where school_id = ${user.schoolId} and upper(code) = upper(${d.data!.code}) and id <> ${id ?? 0}`;
  if (dup) redirect(`/transport/routes?${id ? `route=${id}` : "new=1"}&error=duplicate`);
  let rid = id;
  if (id) { await ownRoute(user.schoolId, id); await sql`update routes set code = ${d.data!.code.toUpperCase()}, name = ${d.data!.name}, monthly_fee = ${d.data!.monthly_fee} where id = ${id}`; }
  else [{ id: rid }] = await sql<{ id: number }[]>`insert into routes (school_id, code, name, monthly_fee) values (${user.schoolId}, ${d.data!.code.toUpperCase()}, ${d.data!.name}, ${d.data!.monthly_fee}) returning id`;
  await audit(user, "transport.route_saved", "route", rid!, d.data!);
  revalidatePath("/transport/routes");
  redirect(`/transport/routes?route=${rid}&saved=1`);
}

export async function addStop(routeId: number, form: FormData) {
  const user = await TM();
  await requirePermission(user, "transport.manage");
  await ownRoute(user.schoolId, routeId);
  const d = z.object({ name: z.string().trim().min(3).max(60), pickup_time: z.string().regex(/^\d{2}:\d{2}$/) }).safeParse(Object.fromEntries(form));
  if (!d.success) err(`/transport/routes?route=${routeId}`, d.error);
  const [last] = await sql<{ sort: number; lat: number; lng: number; t: string }[]>`select sort, lat, lng, to_char(pickup_time, 'HH24:MI') as t from route_stops where route_id = ${routeId} order by sort desc limit 1`;
  if (last && d.data!.pickup_time <= last.t) redirect(`/transport/routes?route=${routeId}&error=order`);
  // Without a geocoder, new stops are placed a short hop after the previous stop on the schematic.
  const lat = (last?.lat ?? 31.5204) + 0.006, lng = (last?.lng ?? 74.3587) + 0.008;
  await sql`insert into route_stops (route_id, name, sort, pickup_time, lat, lng) values (${routeId}, ${d.data!.name}, ${(last?.sort ?? 0) + 1}, ${d.data!.pickup_time}, ${lat}, ${lng})`;
  await audit(user, "transport.stop_added", "route", routeId, d.data!);
  redirect(`/transport/routes?route=${routeId}&saved=1`);
}

export async function moveStop(routeId: number, stopId: number, dir: -1 | 1) {
  const user = await TM();
  await requirePermission(user, "transport.manage");
  await ownRoute(user.schoolId, routeId);
  const stops = await sql<{ id: number; sort: number; pickup_time: string }[]>`select id, sort, pickup_time::text from route_stops where route_id = ${routeId} order by sort`;
  const i = stops.findIndex((s) => s.id === stopId), j = i + dir;
  if (i < 0 || j < 0 || j >= stops.length) redirect(`/transport/routes?route=${routeId}`);
  // Swap position and pickup time so times stay in order along the route.
  await sql.begin(async (tx) => {
    await tx`update route_stops set sort = ${stops[j].sort}, pickup_time = ${stops[j].pickup_time} where id = ${stops[i].id}`;
    await tx`update route_stops set sort = ${stops[i].sort}, pickup_time = ${stops[i].pickup_time} where id = ${stops[j].id}`;
  });
  await audit(user, "transport.stops_reordered", "route", routeId);
  redirect(`/transport/routes?route=${routeId}&reordered=1`);
}

export async function removeStop(routeId: number, stopId: number) {
  const user = await TM();
  await requirePermission(user, "transport.manage");
  await ownRoute(user.schoolId, routeId);
  const [used] = await sql<{ n: number }[]>`select count(*)::int as n from transport_assignments where stop_id = ${stopId} or drop_stop_id = ${stopId}`;
  if (used.n) redirect(`/transport/routes?route=${routeId}&error=in_use&n=${used.n}`);
  await sql`delete from route_stops where id = ${stopId} and route_id = ${routeId}`;
  await audit(user, "transport.stop_removed", "route", routeId, { stopId }, "warning");
  redirect(`/transport/routes?route=${routeId}&saved=1`);
}

export async function notifyRouteParents(routeId: number) {
  const user = await TM();
  await requirePermission(user, "transport.manage");
  const r = await ownRoute(user.schoolId, routeId);
  const stops = await sql<{ name: string; t: string }[]>`select name, to_char(pickup_time, 'HH24:MI') as t from route_stops where route_id = ${routeId} order by sort`;
  await notifyRoute(routeId, `Route update: ${r.name}`, `Pickup times: ${stops.map((s) => `${s.name} ${s.t}`).join(", ")}`);
  await audit(user, "transport.parents_notified", "route", routeId);
  redirect(`/transport/routes?route=${routeId}&notified=1`);
}

// ── Vehicles ────────────────────────────────────────────────────────────
export async function saveVehicle(form: FormData) {
  const user = await TM();
  await requirePermission(user, "transport.manage");
  const id = Number(form.get("id")) || null;
  const back = `/transport/vehicles${id ? `?vehicle=${id}` : "?new=1"}`;
  const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).transform((v) => v || null);
  const d = z.object({
    reg_no: z.string().trim().regex(/^[A-Z]{2,4}-?\d{2}-?\d{3,4}$|^[A-Z]{3}-\d{3}$/i), model: z.string().trim().max(60), capacity: z.coerce.number().int().min(4).max(80),
    route_id: z.coerce.number().int().optional(), driver_name: z.string().trim().min(3).max(60), driver_phone: z.string().trim().regex(/^[+\d][\d\s-]{6,18}$/), driver_license: z.string().trim().min(4).max(30),
    gps_device_id: z.string().trim().max(30), status: z.enum(["active", "maintenance", "inactive"]), fitness_due: date, insurance_due: date, license_expiry: date, emergency_contact: z.string().trim().max(30),
  }).safeParse(Object.fromEntries(form));
  if (!d.success) err(back, d.error);
  const v = d.data!;
  if (v.status === "active" && [v.license_expiry, v.insurance_due, v.fitness_due].some((d) => d && d < todayISO())) redirect(`${back}&error=expired`);
  const route = v.route_id || null;
  if (route) await ownRoute(user.schoolId, route);
  if (id) {
    await sql`update vehicles set reg_no = ${v.reg_no.toUpperCase()}, model = ${v.model}, capacity = ${v.capacity}, route_id = ${route}, driver_name = ${v.driver_name}, driver_phone = ${v.driver_phone}, driver_license = ${v.driver_license},
      verified_ping_at = case when gps_device_id = ${v.gps_device_id} then verified_ping_at else null end,
      gps_device_id = ${v.gps_device_id}, status = ${v.status}, fitness_due = ${v.fitness_due}, insurance_due = ${v.insurance_due}, license_expiry = ${v.license_expiry}, emergency_contact = ${v.emergency_contact}
      where id = ${id} and school_id = ${user.schoolId}`;
  } else {
    await sql`insert into vehicles (school_id, reg_no, model, capacity, route_id, driver_name, driver_phone, driver_license, gps_device_id, status, fitness_due, insurance_due, license_expiry, emergency_contact)
      values (${user.schoolId}, ${v.reg_no.toUpperCase()}, ${v.model}, ${v.capacity}, ${route}, ${v.driver_name}, ${v.driver_phone}, ${v.driver_license}, ${v.gps_device_id}, ${v.status}, ${v.fitness_due}, ${v.insurance_due}, ${v.license_expiry}, ${v.emergency_contact})`;
  }
  await audit(user, "transport.vehicle_saved", "vehicle", v.reg_no, { status: v.status });
  revalidatePath("/transport/vehicles");
  redirect("/transport/vehicles?saved=1");
}

export async function logMaintenance(vehicleId: number, form: FormData) {
  const user = await TM();
  await requirePermission(user, "transport.manage");
  const note = String(form.get("note") ?? "").trim();
  if (note.length < 4) redirect(`/transport/vehicles?vehicle=${vehicleId}&error=note`);
  const [v] = await sql<{ reg_no: string }[]>`select reg_no from vehicles where id = ${vehicleId} and school_id = ${user.schoolId}`;
  if (!v) redirect("/transport/vehicles");
  await audit(user, "vehicle.maintenance", "vehicle", vehicleId, { note, reg_no: v.reg_no });
  redirect(`/transport/vehicles?vehicle=${vehicleId}&logged=1`);
}

// ── Assignments ─────────────────────────────────────────────────────────
export async function assignStudent(form: FormData) {
  const user = await TM();
  await requirePermission(user, "transport.manage");
  const adm = String(form.get("student") ?? "").split("·")[0].trim();
  const routeId = Number(form.get("route_id")), stopId = Number(form.get("stop_id")), dropId = Number(form.get("drop_stop_id")) || null;
  const startsOn = String(form.get("starts_on") ?? "");
  const back = `/transport/assignments?route=${routeId}`;
  const [s] = await sql<{ id: number; full_name: string; guardian_user: number | null; phone: string | null }[]>`
    select s.id, s.full_name, g.user_id as guardian_user, g.phone from students s left join guardians g on g.id = s.guardian_id where s.school_id = ${user.schoolId} and s.admission_no = ${adm} and s.status = 'active'`;
  if (!s) redirect(`${back}&error=student`);
  const [stop] = await sql`select 1 from route_stops st join routes r on r.id = st.route_id where st.id = ${stopId} and r.id = ${routeId} and r.school_id = ${user.schoolId}`;
  if (!stop) redirect(`${back}&error=stop`);
  if (dropId) {
    const [drop] = await sql`select 1 from route_stops where id = ${dropId} and route_id = ${routeId}`;
    if (!drop) redirect(`${back}&error=stop`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) redirect(`${back}&error=starts_on`);
  if (form.get("consent") !== "on") redirect(`${back}&error=consent`);
  if (!s.phone) redirect(`${back}&error=contact`);
  const [cap] = await sql<{ riders: number; capacity: number }[]>`
    select (select count(*) from transport_assignments a join students x on x.id = a.student_id where a.route_id = ${routeId} and x.status = 'active' and a.student_id <> ${s.id})::int as riders,
      coalesce((select sum(capacity) from vehicles where route_id = ${routeId} and status = 'active'), 0)::int as capacity`;
  if (cap.riders >= cap.capacity && form.get("override") !== "on") redirect(`${back}&error=capacity&student=${encodeURIComponent(String(form.get("student")))}`);
  await sql`insert into transport_assignments (student_id, route_id, stop_id, drop_stop_id, starts_on, consent) values (${s.id}, ${routeId}, ${stopId}, ${dropId}, ${startsOn}, true)
    on conflict (student_id) do update set route_id = excluded.route_id, stop_id = excluded.stop_id, drop_stop_id = excluded.drop_stop_id, starts_on = excluded.starts_on, consent = true`;
  if (s.guardian_user) await sql`insert into notifications (user_id, title, body, link) values (${s.guardian_user}, 'Transport assigned', ${`${s.full_name} is assigned to a school bus route from ${startsOn}.`}, '/parent/transport')`;
  await audit(user, "transport.student_assigned", "student", adm, { routeId, stopId, override: form.get("override") === "on" });
  revalidatePath("/transport/assignments");
  redirect(`${back}&assigned=1`);
}

export async function unassignStudent(studentId: number, routeId: number) {
  const user = await TM();
  await requirePermission(user, "transport.manage");
  await sql`delete from transport_assignments a using students s where a.student_id = ${studentId} and s.id = a.student_id and s.school_id = ${user.schoolId}`;
  await audit(user, "transport.student_unassigned", "student", studentId, {}, "warning");
  redirect(`/transport/assignments?route=${routeId}&removed=1`);
}

// ── Trips ───────────────────────────────────────────────────────────────
export async function scheduleToday() {
  const user = await TM();
  await requirePermission(user, "transport.manage");
  const day = todayISO();
  const rows = await sql`insert into trips (school_id, vehicle_id, route_id, trip_date, direction)
    select ${user.schoolId}, v.id, v.route_id, ${day}::date, d from vehicles v cross join (values ('pickup'), ('drop')) x(d)
    where v.school_id = ${user.schoolId} and v.status = 'active' and v.route_id is not null
      and not exists (select 1 from trips t where t.vehicle_id = v.id and t.trip_date = ${day}::date and t.direction = x.d) returning id`;
  await audit(user, "transport.trips_scheduled", "trip", day, { count: rows.length });
  redirect(`/transport/trips?scheduled=${rows.length}`);
}

export async function startTrip(tripId: number) {
  const user = await TM();
  await requirePermission(user, "transport.manage");
  const [t] = await sql<{ route_id: number; direction: string }[]>`update trips set status = 'in_progress', started_at = now(), progress = 0 where id = ${tripId} and school_id = ${user.schoolId} and status = 'scheduled' returning route_id, direction`;
  if (t) { await notifyRoute(t.route_id, "Bus has left", t.direction === "pickup" ? "The school bus has started the morning pickup." : "The school bus has left school for drop-off."); await audit(user, "transport.trip_started", "trip", tripId); }
  redirect(`/transport/trips?trip=${tripId}`);
}

export async function saveBoarding(tripId: number, form: FormData) {
  const user = await TM();
  await requirePermission(user, "transport.manage");
  const [t] = await sql<{ route_id: number; status: string; direction: string }[]>`select route_id, status, direction from trips where id = ${tripId} and school_id = ${user.schoolId}`;
  if (!t) redirect("/transport/trips");
  if (t.status === "scheduled") redirect(`/transport/trips?trip=${tripId}&error=not_started`);
  let n = 0;
  for (const [k, v] of form.entries()) {
    if (!k.startsWith("b_")) continue;
    const sid = Number(k.slice(2)), st = String(v);
    if (!["boarded", "absent", "dropped"].includes(st)) continue;
    const note = String(form.get(`n_${sid}`) ?? "").slice(0, 120);
    const [changed] = await sql<{ guardian: number | null; name: string }[]>`
      insert into trip_boardings (trip_id, student_id, status, note) select ${tripId}, a.student_id, ${st}, ${note} from transport_assignments a where a.student_id = ${sid} and a.route_id = ${t.route_id}
      on conflict (trip_id, student_id) do update set status = excluded.status, note = excluded.note, at = case when trip_boardings.status = excluded.status then trip_boardings.at else now() end
      returning (select g.user_id from students s join guardians g on g.id = s.guardian_id where s.id = ${sid}) as guardian, (select full_name from students where id = ${sid}) as name`;
    if (changed) { n++; if (changed.guardian && st !== "absent") await sql`insert into notifications (user_id, title, body, link) select ${changed.guardian}, ${st === "boarded" ? "Boarded the bus" : "Dropped off"}, ${`${changed.name} ${st === "boarded" ? "boarded the school bus" : "was dropped off"} at ${new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Karachi" })}.`}, '/parent/transport'
      where not exists (select 1 from notifications where user_id = ${changed.guardian} and title = ${st === "boarded" ? "Boarded the bus" : "Dropped off"} and created_at > now() - interval '30 minutes')`; }
  }
  await audit(user, "transport.boarding_saved", "trip", tripId, { rows: n });
  redirect(`/transport/trips?trip=${tripId}&saved=1`);
}

export async function reportIncident(tripId: number, form: FormData) {
  const user = await TM();
  await requirePermission(user, "transport.manage");
  const d = z.object({ kind: z.enum(["delay", "breakdown", "accident", "behaviour", "medical", "other"]), severity: z.enum(["low", "medium", "high"]), description: z.string().trim().min(5).max(500) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/transport/trips?trip=${tripId}&error=incident`);
  const [t] = await sql<{ vehicle_id: number; route_id: number }[]>`select vehicle_id, route_id from trips where id = ${tripId} and school_id = ${user.schoolId}`;
  if (!t) redirect("/transport/trips");
  await sql`insert into trip_incidents (school_id, trip_id, vehicle_id, severity, description, kind) values (${user.schoolId}, ${tripId}, ${t.vehicle_id}, ${d.data.severity}, ${d.data.description}, ${d.data.kind})`;
  if (form.get("notify") === "on") await notifyRoute(t.route_id, d.data.kind === "delay" ? "Bus delayed" : "Transport update", d.data.description);
  await audit(user, "transport.incident_reported", "trip", tripId, d.data, d.data.severity === "high" ? "critical" : "warning");
  redirect(`/transport/trips?trip=${tripId}&reported=1`);
}

export async function resolveIncident(id: number, tripId: number) {
  const user = await TM();
  await requirePermission(user, "transport.manage");
  await sql`update trip_incidents set status = 'resolved' where id = ${id} and school_id = ${user.schoolId}`;
  await audit(user, "transport.incident_resolved", "incident", id);
  redirect(`/transport/trips?trip=${tripId}`);
}

export async function completeTrip(tripId: number) {
  const user = await TM();
  await requirePermission(user, "transport.manage");
  const [t] = await sql<{ direction: string; route_id: number }[]>`select direction, route_id from trips where id = ${tripId} and school_id = ${user.schoolId} and status = 'in_progress'`;
  if (!t) redirect(`/transport/trips?trip=${tripId}`);
  if (t.direction === "drop") {
    const [open] = await sql<{ n: number }[]>`select count(*)::int as n from trip_boardings where trip_id = ${tripId} and status = 'boarded'`;
    if (open.n) redirect(`/transport/trips?trip=${tripId}&error=not_dropped&n=${open.n}`);
  }
  await sql`update trips set status = 'completed', ended_at = now(), progress = 1 where id = ${tripId}`;
  await audit(user, "transport.trip_completed", "trip", tripId);
  redirect(`/transport/trips?trip=${tripId}&completed=1`);
}
