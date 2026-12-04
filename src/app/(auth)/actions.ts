"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import {
  audit,
  checkToken,
  consumeToken,
  createSession,
  createToken,
  destroySession,
  hashPassword,
  MAX_FAILED_LOGINS,
  verifyPassword,
} from "@/lib/auth";
import { sql } from "@/lib/db";
import { roleConfig, type Role } from "@/lib/roles";
import { cookies } from "next/headers";

export type FormState = { error?: string; fieldErrors?: Record<string, string[]>; ok?: string; devCode?: string; devLink?: string } | undefined;

const MFA_COOKIE = "sp_mfa";

// ── Sign in ──────────────────────────────────────────────────────────
const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  password: z.string().min(1, "Enter your password."),
  next: z.string().optional(),
});

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const parsed = loginSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const { email, password, next } = parsed.data;

  const [user] = await sql<{ id: number; role: Role; school_id: number | null; status: string; failed_logins: number; password_hash: string; mfa_enabled: boolean; school_status: string | null; onboarded: boolean; expired: boolean }[]>`
    select u.id, u.role, u.school_id, u.status, u.failed_logins, u.password_hash, u.onboarded_at is not null as onboarded,
      coalesce(u.access_expires_on < current_date, false) as expired,
      (u.mfa_enabled or coalesce(ss.value->'mfaRequiredRoles' ? u.role::text, false)) as mfa_enabled, s.status as school_status
    from users u left join schools s on s.id = u.school_id
    left join school_settings ss on ss.school_id = u.school_id and ss.key = 'security'
    where u.email = ${email}`;

  if (!user) {
    await audit(null, "auth.failed_login", "user", email, {}, "warning");
    redirect("/login?error=invalid");
  }
  if (user.status === "locked") redirect("/account-locked");
  if (user.status !== "active" || user.expired) redirect("/login?error=invalid");

  if (!(await verifyPassword(password, user.password_hash))) {
    const [{ failed_logins }] = await sql<{ failed_logins: number }[]>`
      update users set failed_logins = failed_logins + 1,
        status = case when failed_logins + 1 >= ${MAX_FAILED_LOGINS} then 'locked' else status end
      where id = ${user.id} returning failed_logins`;
    await audit({ id: user.id, schoolId: user.school_id }, "auth.failed_login", "user", user.id, { attempts: failed_logins }, "warning");
    if (failed_logins >= MAX_FAILED_LOGINS) redirect("/account-locked");
    redirect(`/login?error=invalid&left=${MAX_FAILED_LOGINS - failed_logins}`);
  }
  if (user.school_status === "suspended") redirect("/login?error=suspended");

  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : user.onboarded ? roleConfig[user.role].home : "/welcome";

  if (user.mfa_enabled) {
    const code = await createToken(user.id, "otp", 10);
    const jar = await cookies();
    jar.set(MFA_COOKIE, JSON.stringify({ uid: user.id, next: safeNext }), { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600 });
    // No SMS provider in the demo: surface the code on the verification page.
    jar.set("sp_mfa_demo", code, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600 });
    redirect("/verify");
  }

  await createSession(user.id);
  await audit({ id: user.id, schoolId: user.school_id }, "auth.login", "user", user.id);
  redirect(safeNext);
}

// ── MFA ──────────────────────────────────────────────────────────────
export async function verifyMfa(_: FormState, form: FormData): Promise<FormState> {
  const jar = await cookies();
  const raw = jar.get(MFA_COOKIE)?.value;
  if (!raw) redirect("/login?expired=1");
  const { uid, next } = JSON.parse(raw) as { uid: number; next: string };
  const code = String(form.get("code") ?? "").replace(/\D/g, "");
  if (code.length !== 6) return { fieldErrors: { code: ["Enter the six-digit code."] } };
  const res = await checkToken("otp", code, uid);
  if (!res.ok) {
    if (res.reason === "too_many") return { error: "Too many incorrect codes. Request a new code." };
    if (res.reason === "expired") return { error: "This code has expired. Request a new code." };
    return { error: "That code is not correct. Check it and try again." };
  }
  await consumeToken(res.tokenId);
  jar.delete(MFA_COOKIE);
  jar.delete("sp_mfa_demo");
  await createSession(uid);
  const [u] = await sql<{ school_id: number | null }[]>`select school_id from users where id = ${uid}`;
  await audit({ id: uid, schoolId: u?.school_id ?? null }, "auth.login", "user", uid, { mfa: true });
  redirect(next);
}

export async function resendMfa(): Promise<FormState> {
  const jar = await cookies();
  const raw = jar.get(MFA_COOKIE)?.value;
  if (!raw) redirect("/login?expired=1");
  const { uid } = JSON.parse(raw) as { uid: number };
  const code = await createToken(uid, "otp", 10);
  jar.set("sp_mfa_demo", code, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600 });
  return { ok: "A new code has been sent." };
}

// ── Sign out ─────────────────────────────────────────────────────────
export async function logout() {
  await destroySession();
  redirect("/login?signedout=1");
}

// ── Forgot / reset password ──────────────────────────────────────────
export async function requestReset(_: FormState, form: FormData): Promise<FormState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  if (!z.string().email().safeParse(email).success) return { fieldErrors: { email: ["Enter a valid email address."] } };
  const [user] = await sql<{ id: number }[]>`select id from users where email = ${email}`;
  const message = "If an account exists for that email, a reset link is on its way. It expires in 30 minutes.";
  if (!user) return { ok: message };
  const token = await createToken(user.id, "reset", 30);
  // No email provider in the demo: show the link so the flow can be completed.
  return { ok: message, devLink: `/reset-password?token=${token}` };
}

const resetSchema = z
  .object({
    token: z.string().min(10),
    password: z.string().min(10, "Use at least 10 characters.").regex(/[0-9]/, "Include at least one number.").regex(/[A-Za-z]/, "Include at least one letter."),
    confirm: z.string(),
  })
  .refine((d) => d.password === d.confirm, { path: ["confirm"], message: "Passwords do not match." });

export async function resetPassword(_: FormState, form: FormData): Promise<FormState> {
  const parsed = resetSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const res = await checkToken("reset", parsed.data.token);
  if (!res.ok) redirect("/reset-password/expired");
  await consumeToken(res.tokenId);
  await sql`update users set password_hash = ${await hashPassword(parsed.data.password)}, status = case when status in ('locked','invited') then 'active' else status end, failed_logins = 0 where id = ${res.userId}`;
  await sql`delete from sessions where user_id = ${res.userId}`;
  await audit({ id: res.userId, schoolId: null }, "auth.password_reset", "user", res.userId);
  redirect("/login?reset=1");
}

// ── School registration (creates a signup request for Super Admin) ──
const registerSchema = z.object({
  school_name: z.string().trim().min(3, "Enter the school's name."),
  contact_name: z.string().trim().min(3, "Enter the administrator's name."),
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  phone: z.string().trim().min(7, "Enter a phone number."),
  city: z.string().trim().min(2, "Enter the city."),
  students_estimate: z.coerce.number().int().min(1, "Enter an approximate student count.").max(50000),
  plan_id: z.coerce.number().int().optional(),
  terms: z.literal("on", { message: "Accept the terms to continue." }),
});

export async function registerSchool(_: FormState, form: FormData): Promise<FormState> {
  const parsed = registerSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const d = parsed.data;
  const [dup] = await sql`select 1 from signup_requests where email = ${d.email} and status in ('new','ready','needs_info')`;
  if (dup) return { error: "A request with this email is already being reviewed." };
  await sql`
    insert into signup_requests (school_name, contact_name, email, phone, city, students_estimate, plan_id)
    values (${d.school_name}, ${d.contact_name}, ${d.email}, ${d.phone}, ${d.city}, ${d.students_estimate}, ${d.plan_id ?? null})`;
  await sql`
    insert into notifications (user_id, title, body, link)
    select id, 'New signup request', ${d.school_name + " · " + d.city}, '/platform/signup-requests' from users where role = 'super_admin'`;
  redirect("/register?submitted=1");
}
