"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, hashPassword, requireUser, verifyPassword } from "@/lib/auth";
import { sql, together } from "@/lib/db";
import { contactEmail, tellOwner } from "@/lib/personal-email";
import { getSetting } from "@/lib/settings";
import { canMessage } from "@/lib/messaging";
import { rateLimit } from "@/lib/rate-limit";

export async function markAllRead() {
  const user = await requireUser();
  await sql`update notifications set read_at = now() where user_id = ${user.id} and read_at is null`;
  revalidatePath("/", "layout");
  redirect("/notifications");
}

export async function openNotification(id: number) {
  const user = await requireUser();
  const [n] = await sql<{ link: string }[]>`update notifications set read_at = coalesce(read_at, now()) where id = ${id} and user_id = ${user.id} returning link`;
  revalidatePath("/", "layout");
  redirect(n?.link && n.link.startsWith("/") ? n.link : "/notifications");
}

export async function saveProfile(form: FormData) {
  const user = await requireUser();
  const d = z.object({ name: z.string().trim().min(3).max(80), phone: z.string().trim().regex(/^[+\d][\d\s-]{6,18}$/).or(z.literal("")), locale: z.enum(["en", "ur"]) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/account?error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  await sql`update users set name = ${d.data.name}, phone = ${d.data.phone}, locale = ${d.data.locale} where id = ${user.id}`;
  await audit(user, "account.profile_saved", "user", user.id);
  revalidatePath("/", "layout");
  redirect("/account?saved=profile");
}

export async function changePassword(form: FormData) {
  const user = await requireUser();
  const current = String(form.get("current") ?? "");
  const next = String(form.get("next") ?? "");
  const confirm = String(form.get("confirm") ?? "");
  const minLen = user.schoolId ? (await getSetting(user.schoolId, "security")).passwordMinLength : 10;
  if (!(await rateLimit(`password-change:${user.id}`, 10, 3600))) redirect("/account?error=current#password");
  const [u] = await sql<{ password_hash: string }[]>`select password_hash from users where id = ${user.id}`;
  if (!(await verifyPassword(current, u.password_hash))) redirect("/account?error=current#password");
  if (next.length < minLen || !/[A-Za-z]/.test(next) || !/\d/.test(next)) redirect(`/account?error=weak&min=${minLen}#password`);
  if (next !== confirm) redirect("/account?error=mismatch#password");
  if (next === current) redirect("/account?error=same#password");
  const hash = await hashPassword(next);
  await together(async () => {
    await sql`update users set password_hash = ${hash} where id = ${user.id}`;
    // Every other device is signed out; this one stays signed in.
    await sql`delete from sessions where user_id = ${user.id} and id <> ${user.sessionId}`;
    await audit(user, "account.password_changed", "user", user.id, {}, "warning");
  });
  await tellOwner(user.id, user.name, "Your password was changed", "The password for your School Pay account was changed from My account, and your other devices were signed out.");
  redirect("/account?saved=password#password");
}

export async function toggleMfa(form: FormData) {
  const user = await requireUser();
  const on = form.get("mfa") === "on";
  if (!on && user.schoolId) {
    const sec = await getSetting(user.schoolId, "security");
    if (sec.mfaRequiredRoles.includes(user.role)) redirect("/account?error=mfa_required#security");
  }
  // A code nobody can receive would lock the person out.
  if (on && !(await contactEmail(user.id))) redirect("/account?error=mfa_email#security");
  await sql`update users set mfa_enabled = ${on} where id = ${user.id}`;
  await audit(user, on ? "account.mfa_enabled" : "account.mfa_disabled", "user", user.id, {}, on ? "info" : "warning");
  redirect("/account?saved=mfa#security");
}

export async function signOutSession(id: string) {
  const user = await requireUser();
  await sql`delete from sessions where id = ${id} and user_id = ${user.id}`;
  redirect("/account?saved=session#security");
}

export async function sendMessage(form: FormData) {
  const user = await requireUser();
  const to = Number(form.get("to"));
  const subject = String(form.get("subject") ?? "").trim().slice(0, 120);
  const body = String(form.get("body") ?? "").trim();
  if (!to || !(await canMessage(user, to))) redirect("/inbox?error=recipient");
  if (body.length < 2 || body.length > 2000) redirect(`/inbox?with=${to}&error=body`);
  if (!(await rateLimit(`message:${user.id}`, 40, 600))) redirect(`/inbox?with=${to}&error=rate`);
  await sql`insert into messages (school_id, sender_id, recipient_id, subject, body) values (${user.schoolId}, ${user.id}, ${to}, ${subject}, ${body})`;
  await sql`insert into notifications (user_id, title, body, link) values (${to}, ${`New message from ${user.name}`}, ${body.slice(0, 140)}, ${`/inbox?with=${user.id}`})`;
  revalidatePath("/inbox");
  redirect(`/inbox?with=${to}&sent=1`);
}
