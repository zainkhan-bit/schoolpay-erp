import "server-only";
import { sql } from "../db";

export type Stop = { id: number; route_id: number; name: string; sort: number; pickup_time: string; lat: number; lng: number };
export type RouteRow = { id: number; code: string; name: string; monthly_fee: number; students: number; capacity: number; vehicle: string | null; vehicle_id: number | null; driver: string | null; stops: Stop[] };

export async function listRoutes(schoolId: number): Promise<RouteRow[]> {
  const rows = await sql<(Omit<RouteRow, "stops"> & { stops: Stop[] | null })[]>`
    select r.id, r.code, r.name, r.monthly_fee::float,
      (select count(*) from transport_assignments a join students s on s.id = a.student_id where a.route_id = r.id and s.status = 'active')::int as students,
      coalesce((select sum(capacity) from vehicles v where v.route_id = r.id and v.status = 'active'), 0)::int as capacity,
      (select reg_no from vehicles v where v.route_id = r.id order by v.status = 'active' desc limit 1) as vehicle,
      (select id from vehicles v where v.route_id = r.id order by v.status = 'active' desc limit 1) as vehicle_id,
      (select driver_name from vehicles v where v.route_id = r.id order by v.status = 'active' desc limit 1) as driver,
      (select json_agg(json_build_object('id', st.id, 'route_id', st.route_id, 'name', st.name, 'sort', st.sort, 'pickup_time', to_char(st.pickup_time, 'HH24:MI'), 'lat', st.lat, 'lng', st.lng) order by st.sort) from route_stops st where st.route_id = r.id) as stops
    from routes r where r.school_id = ${schoolId} order by r.code`;
  return rows.map((r) => ({ ...r, stops: r.stops ?? [] }));
}

export type Vehicle = { id: number; reg_no: string; model: string; capacity: number; route_id: number | null; route: string | null; driver_name: string; driver_phone: string; driver_license: string; gps_device_id: string; status: string;
  fitness_due: string | null; insurance_due: string | null; license_expiry: string | null; emergency_contact: string; last_lat: number | null; last_lng: number | null; last_speed: number | null; last_ping_at: string | null };

export async function listVehicles(schoolId: number) {
  return sql<Vehicle[]>`
    select v.id, v.reg_no, v.model, v.capacity, v.route_id, r.name as route, v.driver_name, v.driver_phone, v.driver_license, v.gps_device_id, v.status,
      v.fitness_due::text, v.insurance_due::text, v.license_expiry::text, v.emergency_contact, v.last_lat, v.last_lng, v.last_speed, v.last_ping_at::text
    from vehicles v left join routes r on r.id = v.route_id where v.school_id = ${schoolId} order by v.reg_no`;
}

export type TripRow = { id: number; route_id: number; route: string; code: string; vehicle_id: number; reg_no: string; direction: "pickup" | "drop"; status: string; started_at: string | null; ended_at: string | null; progress: number; boarded: number; absent: number; dropped: number; riders: number; incidents: number };

export async function tripsOn(schoolId: number, day: string) {
  return sql<TripRow[]>`
    select t.id, t.route_id, r.name as route, r.code, t.vehicle_id, v.reg_no, t.direction, t.status, t.started_at::text, t.ended_at::text, t.progress::float,
      (select count(*) from trip_boardings b where b.trip_id = t.id and b.status = 'boarded')::int as boarded,
      (select count(*) from trip_boardings b where b.trip_id = t.id and b.status = 'absent')::int as absent,
      (select count(*) from trip_boardings b where b.trip_id = t.id and b.status = 'dropped')::int as dropped,
      (select count(*) from transport_assignments a join students s on s.id = a.student_id where a.route_id = t.route_id and s.status = 'active')::int as riders,
      (select count(*) from trip_incidents i where i.trip_id = t.id)::int as incidents
    from trips t join routes r on r.id = t.route_id join vehicles v on v.id = t.vehicle_id
    where t.school_id = ${schoolId} and t.trip_date = ${day} order by t.direction desc, r.code`;
}

/** A vehicle is "online" if its GPS unit pinged within 5 minutes. */
export const isOnline = (v: { last_ping_at: string | null; gps_device_id: string }) => Boolean(v.gps_device_id && v.last_ping_at && Date.now() - new Date(v.last_ping_at).getTime() < 5 * 60e3);

/**
 * GPS simulator for the demo: there is no hardware feed, so each refresh advances in-progress trips along their stops
 * (about one stop every 8 minutes since the trip started) and records a fresh ping for vehicles with a GPS unit.
 */
export async function simulateGps(schoolId: number) {
  const live = await sql<{ id: number; vehicle_id: number; route_id: number; direction: string; started_at: string | null; gps: string; status: string }[]>`
    select t.id, t.vehicle_id, t.route_id, t.direction, t.started_at::text, v.gps_device_id as gps, v.status from trips t join vehicles v on v.id = t.vehicle_id
    where t.school_id = ${schoolId} and t.status = 'in_progress'`;
  for (const t of live) {
    if (!t.gps || t.status !== "active") continue;
    const stops = await sql<{ lat: number; lng: number }[]>`select lat, lng from route_stops where route_id = ${t.route_id} order by sort`;
    if (!stops.length) continue;
    const path = t.direction === "drop" ? [...stops].reverse() : stops;
    const mins = t.started_at ? (Date.now() - new Date(t.started_at).getTime()) / 60e3 : 0;
    const progress = Math.min(0.999, mins / (8 * Math.max(1, path.length - 1)));
    const seg = progress * (path.length - 1);
    const a = path[Math.floor(seg)], b = path[Math.min(path.length - 1, Math.floor(seg) + 1)], f = seg - Math.floor(seg);
    await sql`update trips set progress = ${progress} where id = ${t.id}`;
    await sql`update vehicles set last_lat = ${a.lat + (b.lat - a.lat) * f}, last_lng = ${a.lng + (b.lng - a.lng) * f}, last_speed = ${20 + Math.round(Math.random() * 25)}, last_ping_at = now() where id = ${t.vehicle_id}`;
  }
}
