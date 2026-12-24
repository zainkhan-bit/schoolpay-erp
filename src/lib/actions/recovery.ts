"use server";

import QRCode from "qrcode";
import { redirect } from "next/navigation";
import { audit, requireSchoolUser, requireUser, verifyPassword } from "../auth";
import { sql } from "../db";
import { familyText } from "../family-language";
import { keepLink } from "../flash-link";
import { appUrl } from "../mailer";
import { rateLimit } from "../rate-limit";
import { startRecovery } from "../recovery";

export type HelpState = { error?: string; wrongPassword?: boolean; link?: string; qr?: string } | undefined;

/** A guardian makes a link with which one linked child chooses a new password. */
export async function helpResetPassword(studentId: number, _: HelpState, form: FormData): Promise<HelpState> {
  // Works in a read-only school as well: getting back in is not a school record.
  const user = await requireSchoolUser(["parent"], { allowLapsed: true });
  const { t } = familyText(user.locale);
  if (!(await rateLimit(`password-change:${user.id}`, 10, 3600))) return { error: t("Too many tries. Try again in an hour.") };
  const [me] = await sql<{ password_hash: string }[]>`select password_hash from users where id = ${user.id}`;
  if (!(await verifyPassword(String(form.get("password") ?? ""), me.password_hash))) return { error: t("Your password is incorrect."), wrongPassword: true };
  const [s] = await sql<{ user_id: number | null }[]>`
    select s.user_id from students s join guardians g on g.id = s.guardian_id
    where s.id = ${studentId} and s.school_id = ${user.schoolId} and g.user_id = ${user.id} and s.status = 'active'`;
  const res = s?.user_id ? await startRecovery(user, s.user_id, "guardian", { studentId }) : ({ ok: false, reason: "not_allowed" } as const);
  if (!res.ok) return { error: t(res.reason === "limit" ? "Too many links were made. Try again in an hour." : "You can’t reset this password. Ask the school office for help.") };
  const link = `${await appUrl()}${res.path}`;
  return { link, qr: await QRCode.toDataURL(link, { margin: 1, width: 220, color: { dark: "#103b3a", light: "#ffffff" } }) };
}

const HOME: Record<string, RegExp> = { school_admin: /^\/admin\/(users|students\/\d+)$/, super_admin: /^\/platform\/schools\/\d+$/ };
/** The school office (or School Pay, for a school's administrator) makes the link when nobody else can. It needs a reason, which stays in the audit log. */
export async function officeRecovery(userId: number, form: FormData) {
  const user = await requireUser(["school_admin", "super_admin"]);
  const asked = String(form.get("back") ?? ""), back = HOME[user.role].test(asked) ? asked : user.role === "super_admin" ? "/platform/schools" : "/admin/users";
  const reason = String(form.get("reason") ?? "").trim().slice(0, 200);
  if (reason.length < 5) redirect(`${back}?recovery_error=reason#accounts`);
  const res = await startRecovery(user, userId, "office", { reason });
  if (!res.ok) redirect(`${back}?recovery_error=${res.reason}#accounts`);
  await keepLink(`recover-${back}`, res.path);
  redirect(`${back}?recovery=${userId}#accounts`);
}

/** Lets a guardian help with a child's password, or stops it, for this one child. */
export async function setGuardianRecovery(studentId: number, on: boolean) {
  const user = await requireSchoolUser(["school_admin"], { allowLapsed: true });
  const [s] = await sql`update students set guardian_recovery = ${on} where id = ${studentId} and school_id = ${user.schoolId} returning id`;
  if (!s) redirect("/admin/students");
  await audit(user, on ? "student.guardian_recovery_allowed" : "student.guardian_recovery_stopped", "student", studentId, {}, "warning");
  redirect(`/admin/students/${studentId}?guardian_recovery=${on ? "on" : "off"}#accounts`);
}
