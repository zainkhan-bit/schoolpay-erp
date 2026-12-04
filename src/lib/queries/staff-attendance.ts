import "server-only";
import QRCode from "qrcode";
import { sql } from "../db";

export type Fence = { lat: number; lng: number; radius: number };

export async function getGeofences(schoolId: number): Promise<Record<number, Fence>> {
  const [row] = await sql<{ value: Record<string, Fence> }[]>`select value from school_settings where school_id = ${schoolId} and key = 'geofence'`;
  return Object.fromEntries(Object.entries(row?.value ?? {}).map(([k, v]) => [Number(k), v]));
}

export async function saveGeofences(schoolId: number, value: Record<number, Fence>) {
  await sql`insert into school_settings (school_id, key, value) values (${schoolId}, 'geofence', ${sql.json(value as never)})
    on conflict (school_id, key) do update set value = excluded.value, updated_at = now()`;
}

export type QrRow = { id: number; code: string; campus: string | null; campus_id: number | null; mode: string; scan_out_required: boolean; expires_at: string; status: string; scans: number; created_at: string; by: string | null };

/** Sessions for a school (optionally one campus). Expired sessions are marked as such before reading. */
export async function listQrSessions(schoolId: number, campusId: number | null) {
  await sql`update qr_sessions set status = 'expired' where school_id = ${schoolId} and status = 'active' and expires_at < now()`;
  return sql<QrRow[]>`
    select q.id, q.code, c.name as campus, q.campus_id, q.mode, q.scan_out_required, q.expires_at::text, q.status, q.scans, q.created_at::text, u.name as by
    from qr_sessions q left join campuses c on c.id = q.campus_id left join users u on u.id = q.created_by
    where q.school_id = ${schoolId} ${campusId ? sql`and q.campus_id = ${campusId}` : sql``} order by q.created_at desc limit 20`;
}

export async function qrSvg(url: string) {
  return QRCode.toString(url, { type: "svg", margin: 1, width: 280, color: { dark: "#0f3d33", light: "#ffffff" } });
}
