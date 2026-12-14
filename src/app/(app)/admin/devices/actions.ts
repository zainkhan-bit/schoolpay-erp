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

/** Connection checks require a configured connector and verified device data. */
export async function syncDevice(id: number) {
  const user = await requireSchoolUser(["school_admin"]);
  const [device] = await sql`select id from biometric_devices where id = ${id} and school_id = ${user.schoolId}`;
  if (!device) redirect("/admin/devices");
  redirect(`/admin/devices?unavailable=${id}`);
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

export async function mapStaffDevice(deviceId: number, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const mapping = z.object({ person: z.string().trim().min(1).max(80), employee: z.coerce.number().int().positive() })
    .safeParse({ person: form.get("person"), employee: form.get("employee") });
  if (!mapping.success) redirect(`/admin/devices?map=${deviceId}&error=mapping`);
  const { person, employee } = mapping.data;
  const [saved] = await sql`
    insert into biometric_staff_links (device_id, person_code, employee_id)
    select d.id, ${person}, e.id from biometric_devices d join employees e on e.school_id = d.school_id
    where d.id = ${deviceId} and d.school_id = ${user.schoolId} and d.consent_confirmed
      and e.id = ${employee} and e.status = 'active'
    on conflict do nothing returning device_id`;
  if (!saved) redirect(`/admin/devices?map=${deviceId}&error=mapping`);
  await audit(user, "device.staff_mapped", "device", deviceId, { employee });
  redirect(`/admin/devices?map=${deviceId}&mapped=1`);
}

export async function removeStaffDeviceMapping(deviceId: number, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const person = String(form.get("person") ?? "");
  if (person.length > 0 && person.length <= 80) {
    const [removed] = await sql<{ employee_id: number }[]>`
      delete from biometric_staff_links m using biometric_devices d
      where m.device_id = d.id and d.id = ${deviceId} and d.school_id = ${user.schoolId}
        and m.person_code = ${person} returning m.employee_id`;
    if (removed) await audit(user, "device.staff_unmapped", "device", deviceId, { employee: removed.employee_id });
  }
  redirect(`/admin/devices?map=${deviceId}`);
}
