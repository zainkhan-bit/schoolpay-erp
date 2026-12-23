"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { sql, together } from "@/lib/db";
import { getGeofences, saveGeofences } from "@/lib/queries/staff-attendance";
import { todayISO } from "@/lib/format";

/** School admins and HR manage QR sessions; coordinators need the staff grant. */
async function manager(back: string) {
  const user = await requireSchoolUser(["school_admin", "hr_officer", "coordinator"]);
  if (user.role === "coordinator") {
    const [g] = await sql<{ campus_id: number | null }[]>`select campus_id from coordinator_grants where user_id = ${user.id} and staff`;
    if (!g) redirect("/forbidden");
    return { user, campusScope: g.campus_id, back };
  }
  return { user, campusScope: null as number | null, back };
}

export async function generateQr(back: string, form: FormData) {
  const { user, campusScope } = await manager(back);
  const d = z.object({
    campus_id: z.coerce.number().int().positive(),
    mode: z.enum(["check_in", "check_out", "both"]),
    minutes: z.coerce.number().int().min(5).max(240),
    scan_out_required: z.string().optional(),
  }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`${back}?error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  if (campusScope && campusScope !== d.data.campus_id) redirect(`${back}?error=campus_id`);
  const [c] = await sql`select 1 from campuses where id = ${d.data.campus_id} and school_id = ${user.schoolId} and status = 'active'`;
  if (!c) redirect(`${back}?error=campus_id`);
  const code = randomBytes(12).toString("base64url");
  // one active session per campus: older ones are invalidated so a leaked code stops working
  const q = await together(async () => {
    await sql`update qr_sessions set status = 'invalidated' where school_id = ${user.schoolId} and campus_id = ${d.data.campus_id} and status = 'active'`;
    const [q] = await sql<{ id: number }[]>`insert into qr_sessions (school_id, campus_id, code, mode, scan_out_required, expires_at, created_by)
    values (${user.schoolId}, ${d.data.campus_id}, ${code}, ${d.data.mode}, ${d.data.scan_out_required === "on"}, now() + make_interval(mins => ${d.data.minutes}), ${user.id}) returning id`;
    return q;
  });
  await audit(user, "qr_session.generated", "qr_session", q.id, { campus: d.data.campus_id, minutes: d.data.minutes });
  redirect(`${back}?show=${q.id}`);
}

export async function invalidateQr(back: string, id: number) {
  const { user, campusScope } = await manager(back);
  const r = await sql`update qr_sessions set status = 'invalidated' where id = ${id} and school_id = ${user.schoolId} and status = 'active' ${campusScope ? sql`and campus_id = ${campusScope}` : sql``}`;
  if (r.count) await audit(user, "qr_session.invalidated", "qr_session", id, {}, "warning");
  redirect(`${back}?invalidated=1`);
}

function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Staff scan the school-issued QR code from their own account; location is checked against the campus geofence when one is set. */
export async function scanQr(form: FormData) {
  const user = await requireSchoolUser();
  const code = String(form.get("code") ?? "").trim();
  const back = `/my-attendance/scan?code=${encodeURIComponent(code)}`;
  const [emp] = await sql<{ id: number }[]>`select id from employees where user_id = ${user.id} and school_id = ${user.schoolId} and status = 'active'`;
  if (!emp) redirect(`${back}&error=not_staff`);
  const [q] = await sql<{ id: number; campus_id: number | null; mode: string; status: string; expired: boolean }[]>`
    select id, campus_id, mode, status, expires_at < now() as expired from qr_sessions where code = ${code} and school_id = ${user.schoolId}`;
  if (!q) redirect(`${back}&error=invalid`);
  if (q.status === "active" && q.expired) await sql`update qr_sessions set status = 'expired' where id = ${q.id}`;
  if (q.status !== "active" || q.expired) redirect(`${back}&error=expired`);
  const lat = Number(form.get("lat")), lng = Number(form.get("lng"));
  const fence = q.campus_id ? (await getGeofences(user.schoolId))[q.campus_id] : undefined;
  if (fence) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) redirect(`${back}&error=location`);
    const dist = metres(fence, { lat, lng });
    if (dist > fence.radius) redirect(`${back}&error=outside&d=${Math.round(dist)}`);
  }
  const [today] = await sql<{ check_in: string | null; check_out: string | null }[]>`select check_in::text, check_out::text from staff_attendance where employee_id = ${emp.id} and on_date = current_date`;
  const pos = Number.isFinite(lat) && lat !== 0 ? { lat, lng } : { lat: null, lng: null };
  let did: "in" | "out";
  if (!today?.check_in) {
    if (q.mode === "check_out") redirect(`${back}&error=mode_in`);
    await sql`insert into staff_attendance (school_id, employee_id, on_date, status, check_in, source, qr_session_id, lat, lng)
      values (${user.schoolId}, ${emp.id}, current_date, case when localtime > '08:15' then 'late' else 'present' end, localtime(0), 'qr', ${q.id}, ${pos.lat}, ${pos.lng})
      on conflict (employee_id, on_date) do update set check_in = excluded.check_in, status = excluded.status, source = 'qr', qr_session_id = excluded.qr_session_id, lat = excluded.lat, lng = excluded.lng`;
    did = "in";
  } else {
    if (q.mode === "check_in") redirect(`${back}&error=mode_out`);
    if (today.check_out) redirect(`${back}&error=done`);
    await sql`update staff_attendance set check_out = localtime(0), qr_session_id = ${q.id} where employee_id = ${emp.id} and on_date = current_date`;
    did = "out";
  }
  await sql`update qr_sessions set scans = scans + 1 where id = ${q.id}`;
  await audit(user, `staff_attendance.qr_${did}`, "qr_session", q.id);
  revalidatePath("/my-attendance");
  redirect(`/my-attendance?${did === "in" ? "checked_in" : "checked_out"}=1`);
}

export async function saveGeofence(form: FormData) {
  const user = await requireSchoolUser(["school_admin", "hr_officer"]);
  const d = z.object({
    campus_id: z.coerce.number().int().positive(),
    lat: z.coerce.number().min(-90).max(90),
    lng: z.coerce.number().min(-180).max(180),
    radius: z.coerce.number().int().min(20).max(2000),
    enabled: z.string().optional(),
  }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/hr/attendance/geofence?error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  const [c] = await sql`select 1 from campuses where id = ${d.data.campus_id} and school_id = ${user.schoolId}`;
  if (!c) redirect("/hr/attendance/geofence?error=campus_id");
  const all = await getGeofences(user.schoolId);
  if (d.data.enabled === "on") all[d.data.campus_id] = { lat: d.data.lat, lng: d.data.lng, radius: d.data.radius };
  else delete all[d.data.campus_id];
  await saveGeofences(user.schoolId, all);
  await audit(user, "geofence.saved", "campus", d.data.campus_id, { radius: d.data.radius, enabled: d.data.enabled === "on" }, "warning");
  redirect(`/hr/attendance/geofence?campus=${d.data.campus_id}&saved=1`);
}

export async function correctStaffAttendance(form: FormData) {
  const user = await requireSchoolUser(["school_admin", "hr_officer"]);
  const d = z.object({
    employee_id: z.coerce.number().int().positive(),
    on_date: z.iso.date(),
    field: z.enum(["status", "check_in", "check_out"]),
    new_value: z.string().trim().min(1).max(10),
    reason: z.string().trim().min(10).max(500),
  }).safeParse(Object.fromEntries(form));
  const back = "/hr/attendance/corrections";
  if (!d.success) redirect(`${back}?error=${String(d.error.issues[0]?.path[0] ?? "form")}#new`);
  if (d.data.on_date > todayISO()) redirect(`${back}?error=on_date#new`);
  if (d.data.field === "status" && !["present", "late", "absent", "leave"].includes(d.data.new_value)) redirect(`${back}?error=new_value#new`);
  if (d.data.field !== "status" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(d.data.new_value)) redirect(`${back}?error=new_value#new`);
  const [e] = await sql`select 1 from employees where id = ${d.data.employee_id} and school_id = ${user.schoolId}`;
  if (!e) redirect(`${back}?error=employee_id#new`);
  await sql.begin(async (tx) => {
    const [old] = await tx<{ status: string; check_in: string | null; check_out: string | null }[]>`
      select status, to_char(check_in, 'HH24:MI') as check_in, to_char(check_out, 'HH24:MI') as check_out from staff_attendance where employee_id = ${d.data.employee_id} and on_date = ${d.data.on_date}`;
    const prev = old ? (old[d.data.field] ?? "") : "";
    if (!old) {
      await tx`insert into staff_attendance (school_id, employee_id, on_date, status, check_in, check_out, source)
        values (${user.schoolId}, ${d.data.employee_id}, ${d.data.on_date}, ${d.data.field === "status" ? d.data.new_value : "present"},
          ${d.data.field === "check_in" ? d.data.new_value : null}, ${d.data.field === "check_out" ? d.data.new_value : null}, 'manual')`;
    } else if (d.data.field === "status") await tx`update staff_attendance set status = ${d.data.new_value}, source = 'manual' where employee_id = ${d.data.employee_id} and on_date = ${d.data.on_date}`;
    else if (d.data.field === "check_in") await tx`update staff_attendance set check_in = ${d.data.new_value}, source = 'manual' where employee_id = ${d.data.employee_id} and on_date = ${d.data.on_date}`;
    else await tx`update staff_attendance set check_out = ${d.data.new_value}, source = 'manual' where employee_id = ${d.data.employee_id} and on_date = ${d.data.on_date}`;
    await tx`insert into attendance_corrections (school_id, employee_id, on_date, field, old_value, new_value, reason, actor_id)
      values (${user.schoolId}, ${d.data.employee_id}, ${d.data.on_date}, ${d.data.field}, ${prev}, ${d.data.new_value}, ${d.data.reason}, ${user.id})`;
  });
  await audit(user, "staff_attendance.corrected", "employee", d.data.employee_id, { date: d.data.on_date, field: d.data.field }, "warning");
  redirect(`${back}?saved=1`);
}

// ── GPS tracker connection ─────────────────────────────────────────────
export async function connectTracker(vehicleId: number, form: FormData) {
  const user = await requireSchoolUser(["transport_manager", "school_admin"]);
  await requirePermission(user, "transport.manage");
  const back = `/transport/vehicles/${vehicleId}/tracker`;
  const tracker = String(form.get("tracker") ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9-]{6,24}$/.test(tracker)) redirect(`${back}?error=tracker`);
  const [dup] = await sql`select 1 from vehicles where gps_device_id = ${tracker} and id <> ${vehicleId}`;
  if (dup) redirect(`${back}?error=taken`);
  const r = await sql`update vehicles set gps_device_id = ${tracker}, verified_ping_at = null, tracker_status = 'not_verified', tracker_verified_at = null where id = ${vehicleId} and school_id = ${user.schoolId}`;
  if (!r.count) redirect("/transport/vehicles");
  await audit(user, "tracker.assigned", "vehicle", vehicleId, { tracker });
  redirect(`${back}?saved=1`);
}

/** Test the tracker: verified once it has reported a position in the last 10 minutes. */
export async function testTracker(vehicleId: number) {
  const user = await requireSchoolUser(["transport_manager", "school_admin"]);
  await requirePermission(user, "transport.manage");
  const [v] = await sql<{ gps_device_id: string | null; fresh: boolean }[]>`
    select gps_device_id, coalesce(verified_ping_at > now() - interval '10 minutes', false) as fresh from vehicles where id = ${vehicleId} and school_id = ${user.schoolId}`;
  if (!v?.gps_device_id) redirect(`/transport/vehicles/${vehicleId}/tracker?error=tracker`);
  const status = v.fresh ? "verified" : "no_signal";
  await sql`update vehicles set tracker_status = ${status}, tracker_verified_at = case when ${v.fresh} then now() else tracker_verified_at end where id = ${vehicleId}`;
  await audit(user, "tracker.tested", "vehicle", vehicleId, { status });
  redirect(`/transport/vehicles/${vehicleId}/tracker?tested=${status}`);
}
