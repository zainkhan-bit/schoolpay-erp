"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getSetting, saveSetting } from "@/lib/settings";

const MFA: Record<string, string[]> = { admins: ["school_admin"], admins_finance: ["school_admin", "accountant", "hr_officer"], all_staff: ["school_admin", "accountant", "hr_officer", "teacher", "librarian", "transport_manager"], off: [] };

export async function saveSecurity(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const d = z.object({
    school_name: z.string().trim().min(3).max(120),
    timeout: z.coerce.number().int().refine((n) => [15, 30, 60, 240].includes(n)),
    mfa: z.enum(["admins", "admins_finance", "all_staff", "off"]),
    retention: z.coerce.number().int().refine((n) => [3, 5, 7, 10].includes(n)),
    min_length: z.coerce.number().int().min(8).max(32),
  }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/admin/settings?error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  const current = await getSetting(user.schoolId, "security");
  const next = { ...current, sessionTimeoutMinutes: d.data.timeout, mfaRequiredRoles: MFA[d.data.mfa], retentionYears: d.data.retention, passwordMinLength: d.data.min_length };
  await sql`update schools set name = ${d.data.school_name} where id = ${user.schoolId}`;
  await saveSetting(user.schoolId, "security", next);
  const weakened = next.mfaRequiredRoles.length < current.mfaRequiredRoles.length || next.sessionTimeoutMinutes > current.sessionTimeoutMinutes;
  await audit(user, "settings.security_saved", "school_settings", "security", next, weakened ? "warning" : "info");
  revalidatePath("/", "layout");
  redirect("/admin/settings?saved=1");
}

export async function revokeSession(id: string) {
  const user = await requireSchoolUser(["school_admin"]);
  const [s] = await sql<{ user_id: number }[]>`delete from sessions se using users u where se.id = ${id} and u.id = se.user_id and u.school_id = ${user.schoolId} returning se.user_id`;
  if (s) await audit(user, "session.revoked", "user", s.user_id, {}, "warning");
  redirect("/admin/settings?revoked=1#sessions");
}

export async function revokeOtherSessions() {
  const user = await requireSchoolUser(["school_admin"]);
  const rows = await sql`delete from sessions se using users u where u.id = se.user_id and u.school_id = ${user.schoolId} and se.user_id <> ${user.id} returning se.id`;
  await audit(user, "session.revoked_all", "school", user.schoolId, { count: rows.length }, "warning");
  redirect(`/admin/settings?revoked=${rows.length}#sessions`);
}

export async function runBackup() {
  const user = await requireSchoolUser(["school_admin"]);
  const [c] = await sql<{ n: number }[]>`select (select count(*) from students where school_id = ${user.schoolId}) + (select count(*) from invoices where school_id = ${user.schoolId}) + (select count(*) from payments where school_id = ${user.schoolId}) as n`;
  await audit({ id: user.id, schoolId: user.schoolId }, "tenant.backup", "school", user.schoolId, { records: Number(c.n) });
  redirect("/admin/settings?backup=1");
}

export async function saveLocalization(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const d = z.object({
    language: z.enum(["en", "ur"]), alternate: z.enum(["ur", "en", "none"]), direction: z.enum(["auto", "ltr", "rtl"]),
    timezone: z.enum(["Asia/Karachi", "Asia/Dubai", "Asia/Riyadh", "UTC"]), currency: z.enum(["PKR", "AED", "SAR", "USD"]),
    date_format: z.enum(["DD MMM YYYY", "DD/MM/YYYY", "YYYY-MM-DD"]),
  }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect("/admin/settings/localization?error=1");
  if (d.data.alternate === d.data.language) redirect("/admin/settings/localization?error=same");
  const value = {
    languages: [d.data.language, ...(d.data.alternate === "none" ? [] : [d.data.alternate])], default: d.data.language, alternate: d.data.alternate,
    direction: d.data.direction, timezone: d.data.timezone, currency: d.data.currency, dateFormat: d.data.date_format, numberFormat: "1,234,567.89", rtlForUrdu: d.data.direction !== "ltr",
  };
  await saveSetting(user.schoolId, "localization", value);
  if (form.get("apply_all") === "on") await sql`update users set locale = ${d.data.language} where school_id = ${user.schoolId}`;
  await audit(user, "settings.localization_saved", "school_settings", "localization", value);
  revalidatePath("/", "layout");
  redirect("/admin/settings/localization?saved=1");
}
