import { z } from "zod";
import { asPublic, sql, withSchool } from "@/lib/db";
import { validDeviceSignature, validDeviceTime } from "@/lib/device-events";

const shared = {
  school: z.string().regex(/^[a-z0-9-]{1,65}$/),
  device: z.string().regex(/^[A-Z0-9-]{4,32}$/),
  id: z.string().min(1).max(120),
  observedAt: z.iso.datetime({ offset: true }),
};

const eventSchema = z.discriminatedUnion("kind", [
  z.object({ ...shared, kind: z.literal("gps"), latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180), speed: z.number().min(0).max(200).optional() }),
  z.object({ ...shared, kind: z.literal("biometric"), person: z.string().min(1).max(80), direction: z.enum(["in", "out"]) }),
]);

export async function POST(request: Request) {
  const timestamp = request.headers.get("x-device-timestamp") ?? "";
  const signature = request.headers.get("x-device-signature") ?? "";
  if (!/^\d{13}$/.test(timestamp) || !/^[a-f0-9]{64}$/.test(signature)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const reader = request.body?.getReader();
  if (!reader) return Response.json({ error: "invalid_event" }, { status: 400 });
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 4096) {
      await reader.cancel();
      return Response.json({ error: "too_large" }, { status: 413 });
    }
    chunks.push(value);
  }
  const body = Buffer.concat(chunks).toString("utf8");
  let value: unknown;
  try { value = JSON.parse(body); } catch { return Response.json({ error: "invalid_event" }, { status: 400 }); }
  const parsed = eventSchema.safeParse(value);
  if (!parsed.success) return Response.json({ error: "invalid_event" }, { status: 400 });
  const event = parsed.data;
  // A school has its own bridge key. No key means ingestion stays disabled for that school.
  let configured: unknown;
  try { configured = JSON.parse(process.env.DEVICE_BRIDGE_KEYS ?? "{}"); } catch { configured = {}; }
  const keys = z.record(z.string(), z.string().min(32)).safeParse(configured);
  const secret = keys.success && Object.hasOwn(keys.data, event.school) ? keys.data[event.school] : "";
  if (!validDeviceSignature(body, timestamp, signature, secret)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const observed = new Date(event.observedAt);
  if (!validDeviceTime(observed)) return Response.json({ error: "timestamp_out_of_range" }, { status: 422 });

  const [known] = await asPublic(() => sql<{ id: number }[]>`select id from schools where slug = ${event.school} and status in ('trial','active')`);
  const outcome = !known ? "unknown_device" : await withSchool(known.id, () => sql.begin(async (tx) => {
    const [school] = await tx<{ id: number; timezone: string }[]>`
      select s.id, coalesce((select name from pg_timezone_names where name = loc.value->>'timezone'), 'Asia/Karachi') as timezone
      from schools s left join school_settings loc on loc.school_id = s.id and loc.key = 'localization'
      where s.slug = ${event.school} and s.status in ('trial','active')`;
    if (!school) return "unknown_device";
    const devices = event.kind === "gps" ? await tx<{ id: number }[]>`
      select id from vehicles where school_id = ${school.id} and gps_device_id = ${event.device} and status = 'active' limit 2 for update`
      : await tx<{ id: number }[]>`select id from biometric_devices where school_id = ${school.id} and serial_no = ${event.device} limit 2 for update`;
    if (devices.length !== 1) return "unknown_device";
    const [device] = devices;
    const [ingest] = await tx<{ id: number }[]>`insert into device_events (school_id, device_kind, device_identifier, external_id, observed_at)
      values (${school.id}, ${event.kind}, ${event.device}, ${event.id}, ${observed})
      on conflict (school_id, device_kind, device_identifier, external_id) do nothing returning id`;
    if (!ingest) return "duplicate";
    let result: string;
    if (event.kind === "gps") {
      const [updated] = await tx`update vehicles set verified_ping_at = ${observed}, last_ping_at = ${observed},
        last_lat = ${event.latitude}, last_lng = ${event.longitude}, last_speed = ${event.speed ?? null}
        where id = ${device.id} and school_id = ${school.id} and (verified_ping_at is null or verified_ping_at < ${observed}) returning id`;
      result = updated ? "applied" : "older_reading";
    } else {
      const [employee] = await tx<{ id: number }[]>`select e.id from biometric_staff_links m join employees e on e.id = m.employee_id
        where m.device_id = ${device.id} and m.person_code = ${event.person} and e.school_id = ${school.id} and e.status = 'active'`;
      const [stamp] = await tx<{ day: string; punch: string }[]>`
        select (${observed}::timestamptz at time zone ${school.timezone})::date::text as day,
          (${observed}::timestamptz at time zone ${school.timezone})::time::text as punch`;
      if (!employee) result = "unmatched_person";
      else if (event.direction === "in") {
        const [applied] = await tx`insert into staff_attendance (school_id, employee_id, on_date, status, source, check_in)
          values (${school.id}, ${employee.id}, ${stamp.day}, 'present', 'biometric', ${stamp.punch})
          on conflict (employee_id, on_date) do update set check_in = least(staff_attendance.check_in, excluded.check_in)
          where staff_attendance.source = 'biometric' and staff_attendance.status in ('present','late') returning id`;
        result = applied ? "applied" : "manual_review";
      } else {
        const [applied] = await tx`update staff_attendance set check_out = greatest(check_out, ${stamp.punch}::time)
          where school_id = ${school.id} and employee_id = ${employee.id} and on_date = ${stamp.day}
            and source = 'biometric' and check_in <= ${stamp.punch}::time returning id`;
        result = applied ? "applied" : "manual_review";
      }
      if (result === "applied") await tx`update biometric_devices set verified_import_at = greatest(verified_import_at, ${observed}),
        last_sync_at = now(), status = 'online' where id = ${device.id}`;
    }
    await tx`update device_events set outcome = ${result} where id = ${ingest.id}`;
    return result;
  }));
  return Response.json({ outcome }, { status: outcome === "unknown_device" ? 404 : 200 });
}
