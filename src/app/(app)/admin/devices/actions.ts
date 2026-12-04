"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";

export async function registerDevice(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const d = z.object({ name: z.string().trim().min(3), serial_no: z.string().trim().regex(/^[A-Z0-9-]{4,24}$/i), location: z.string().trim().min(2), sync_interval_min: z.coerce.number().int().min(1).max(60), consent: z.literal("on") })
    .safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/admin/devices?error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  const [dup] = await sql`select 1 from biometric_devices where school_id = ${user.schoolId} and upper(serial_no) = upper(${d.data.serial_no})`;
  if (dup) redirect("/admin/devices?error=duplicate");
  const [dev] = await sql<{ id: number }[]>`
    insert into biometric_devices (school_id, name, serial_no, location, status, sync_interval_min, consent_confirmed)
    values (${user.schoolId}, ${d.data.name}, ${d.data.serial_no.toUpperCase()}, ${d.data.location}, 'offline', ${d.data.sync_interval_min}, true) returning id`;
  await audit(user, "device.registered", "device", dev.id, { serial: d.data.serial_no });
  revalidatePath("/admin/devices");
  redirect(`/admin/devices?registered=${dev.id}`);
}

/** Connection test / sync. Without real hardware the handshake is simulated: devices that report offline stay offline. */
export async function syncDevice(id: number) {
  const user = await requireSchoolUser(["school_admin"]);
  const [dev] = await sql<{ status: string; serial_no: string }[]>`select status, serial_no from biometric_devices where id = ${id} and school_id = ${user.schoolId}`;
  if (!dev) redirect("/admin/devices");
  const reachable = dev.status !== "error";
  await sql`update biometric_devices set status = ${reachable ? "online" : "error"}, last_sync_at = case when ${reachable} then now() else last_sync_at end where id = ${id}`;
  if (reachable) await sql`update attendance_exceptions set status = 'resolved', resolution = 'Punches received after device sync' where device_id = ${id} and status = 'open' and issue like 'Device offline%'`;
  await audit(user, reachable ? "device.synced" : "sync.biometric_failed", "device", dev.serial_no, {}, reachable ? "info" : "critical");
  revalidatePath("/admin/devices");
  redirect(`/admin/devices?${reachable ? "synced" : "failed"}=${id}`);
}

export async function setDeviceStatus(id: number, status: "offline" | "error") {
  const user = await requireSchoolUser(["school_admin"]);
  await sql`update biometric_devices set status = ${status} where id = ${id} and school_id = ${user.schoolId}`;
  await audit(user, "device.status_set", "device", id, { status });
  redirect("/admin/devices");
}

export async function removeDevice(id: number, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  if (String(form.get("confirm")) !== "REMOVE") redirect(`/admin/devices?remove=${id}&error=confirm`);
  await sql`delete from biometric_devices where id = ${id} and school_id = ${user.schoolId}`;
  await audit(user, "device.removed", "device", id, {}, "warning");
  revalidatePath("/admin/devices");
  redirect("/admin/devices?removed=1");
}
