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
  hashToken,
  LOCK_SECONDS,
  MAX_FAILED_LOGINS,
  MAX_FAILED_LOGINS_EVERYWHERE,
  verifyPassword,
} from "@/lib/auth";
import { asAuth, asPublic, sql, together } from "@/lib/db";
import { resolveLogin } from "@/lib/identity";
import { parseLoginIdentifier } from "@/lib/identity-core";
import { appUrl, sendCodeEmail, sendLinkEmail } from "@/lib/mailer";
import { tellOwner } from "@/lib/personal-email";
import { normalizeBackupCode, verifyTotp } from "@/lib/totp";
import { DEMO_COOKIE, MFA_COOKIE, pendingChallenge } from "@/lib/mfa";
import { roleConfig, type Role } from "@/lib/roles";
import { clientIp, countFailure, failures, forgetFailures, limitByIp, rateLimit } from "@/lib/rate-limit";
import { safePath } from "@/lib/safe-path";
import { showCodesOnScreen } from "@/lib/mailer";
import { cookies } from "next/headers";

export type FormState = { error?: string; fieldErrors?: Record<string, string[]>; ok?: string; devCode?: string; devLink?: string } | undefined;


// A real bcrypt hash of a random string, compared against when the email is unknown.
const DUMMY_HASH = "$2b$10$MQdRxNlfQ3/4Iun08.XseuVHyrfKFNgManHlydOzGlE0HRDRy7cVS";

// ── Sign in ──────────────────────────────────────────────────────────
const loginSchema = z.object({
  // Email, institutional email or SchoolPay student ID
  email: z.string().trim().toLowerCase().min(3, "Enter your email or student ID.").max(160),
  password: z.string().min(1, "Enter your password."),
  next: z.string().optional(),
});

export async function login(_: FormState, form: FormData): Promise<FormState> {
  return asAuth(() => loginStep(_, form));
}
async function loginStep(_: FormState, form: FormData): Promise<FormState> {
  const parsed = loginSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const { email, password, next } = parsed.data;
  // Throttle guessing per network, and per network and account, on top of the temporary lockout below.
  if (!(await limitByIp("login", 30, 900)) || !(await rateLimit(`login:email:${email}:${await clientIp()}`, 15, 900))) redirect("/login?error=too_many");
  const userId = await resolveLogin(email);

  const [user] = await sql<{ id: number; role: Role; school_id: number | null; status: string; failed_logins: number; password_hash: string; mfa_enabled: boolean; school_status: string | null; onboarded: boolean; expired: boolean; totp: boolean; locked: boolean }[]>`
    select u.id, u.role, u.school_id, u.status, u.failed_logins, u.password_hash, u.onboarded_at is not null as onboarded,
      coalesce(u.access_expires_on < current_date, false) as expired, coalesce(u.locked_until > now(), false) as locked,
      (u.mfa_enabled or coalesce(ss.value->'mfaRequiredRoles' ? u.role::text, false)) as mfa_enabled, s.status as school_status, u.totp_enabled_at is not null as totp
    from users u left join schools s on s.id = u.school_id
    left join school_settings ss on ss.school_id = u.school_id and ss.key = 'security'
    where u.id = ${userId ?? 0}`;

  if (!user) {
    // Spend the same time as a real check so response time does not reveal which emails exist.
    await verifyPassword(password, DUMMY_HASH);
    await audit(null, "auth.failed_login", "user", email, {}, "warning");
    redirect("/login?error=invalid");
  }
  // Wrong passwords first lock the network they come from, so a stranger can't keep the owner out by guessing.
  // The whole account locks only when many networks guess at once.
  const failKey = `login-fail:${user.id}:${await clientIp()}`;
  if (user.status === "locked" || user.locked || (await failures(failKey, LOCK_SECONDS)) >= MAX_FAILED_LOGINS) redirect("/account-locked");
  if (user.status !== "active" || user.expired) redirect("/login?error=invalid");

  if (!(await verifyPassword(password, user.password_hash))) {
    const here = await countFailure(failKey, LOCK_SECONDS);
    const [{ locked }] = await sql<{ locked: boolean }[]>`
      update users set failed_logins = case when failed_logins + 1 >= ${MAX_FAILED_LOGINS_EVERYWHERE} then 0 else failed_logins + 1 end,
        locked_until = case when failed_logins + 1 >= ${MAX_FAILED_LOGINS_EVERYWHERE} then now() + make_interval(secs => ${LOCK_SECONDS}) else locked_until end
      where id = ${user.id} returning coalesce(locked_until > now(), false) as locked`;
    await audit({ id: user.id, schoolId: user.school_id }, "auth.failed_login", "user", user.id, { attempts: here }, "warning");
    if (locked || here >= MAX_FAILED_LOGINS) {
      await audit({ id: user.id, schoolId: user.school_id }, "auth.locked", "user", user.id, { minutes: LOCK_SECONDS / 60, scope: locked ? "account" : "network" }, "critical");
      redirect("/account-locked");
    }
    redirect("/login?error=invalid");
  }
  await forgetFailures(failKey);
  if (user.school_status === "suspended") redirect("/login?error=suspended");

  const safeNext = safePath(next, user.onboarded ? roleConfig[user.role].home : "/welcome");

  if (user.mfa_enabled || user.totp) {
    const challenge = await createToken(user.id, "mfa", 10);
    const jar = await cookies();
    jar.set(MFA_COOKIE, JSON.stringify({ c: challenge, next: safeNext }), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 600 });
    jar.delete(DEMO_COOKIE);
    // Authenticator users type the code from their app; everyone else gets a code by email.
    if (!user.totp) await issueEmailCode(user.id, true);
    redirect(user.totp ? "/verify" : "/verify?method=email");
  }

  await createSession(user.id);
  await audit({ id: user.id, schoolId: user.school_id }, "auth.login", "user", user.id);
  redirect(safeNext);
}

// ── Two-step verification ────────────────────────────────────────────
const MAX_CODE_ATTEMPTS = 5;

/** Creates a fresh email code, unless one was sent in the last minute. */
async function issueEmailCode(userId: number, afterPassword = false): Promise<{ ok: true } | { ok: false; error: string }> {
  const [recent] = await sql<{ wait: number; sent_hour: number }[]>`
    select coalesce(ceil(extract(epoch from (max(created_at) + interval '60 seconds' - now())))::int, 0) as wait,
      count(*) filter (where created_at > now() - interval '1 hour')::int as sent_hour
    from auth_tokens where user_id = ${userId} and kind = 'otp' and created_at > now() - interval '1 hour'`;
  // Right after a correct password a fresh code is always sent; the limits guard the resend button.
  if (!afterPassword && recent && recent.wait > 0) return { ok: false, error: `Please wait ${recent.wait} seconds before asking for another code.` };
  if (!afterPassword && recent && recent.sent_hour >= 6) return { ok: false, error: "Too many codes were sent in the last hour. Try again later or use another way to verify." };
  const [u] = await sql<{ name: string; email: string | null }[]>`select name, contact_email(id) as email from users where id = ${userId}`;
  if (!u.email) return { ok: false, error: "This account has no email address that can receive codes. Use your authenticator app or a backup code, or ask your school office for help." };
  const code = await createToken(userId, "otp", 10, sql, { email: u.email });
  const result = await sendCodeEmail(u.email, u.name, code);
  const jar = await cookies();
  if (result === "demo") {
    // Without an email provider the code is shown on screen, but only for the public demo accounts.
    if (!showCodesOnScreen(u.email)) return { ok: false, error: "Email is not set up for this school yet, so a code cannot be sent. Use your authenticator app or a backup code." };
    jar.set(DEMO_COOKIE, code, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600 });
  }
  if (result === "failed") return { ok: false, error: "We could not send the email just now. Try again in a minute, or use another way to verify." };
  return { ok: true };
}

async function failAttempt(challengeId: number, message: string): Promise<FormState> {
  const [row] = await sql<{ attempts: number }[]>`update auth_tokens set attempts = attempts + 1 where id = ${challengeId} returning attempts`;
  if (row && row.attempts >= MAX_CODE_ATTEMPTS) {
    await consumeToken(challengeId);
    const jar = await cookies();
    jar.delete(MFA_COOKIE);
    jar.delete(DEMO_COOKIE);
    redirect("/login?error=mfa_attempts");
  }
  return { error: `${message} ${MAX_CODE_ATTEMPTS - (row?.attempts ?? 0)} tries left.` };
}

export async function verifyMfa(_: FormState, form: FormData): Promise<FormState> {
  return asAuth(() => verifyMfaStep(_, form));
}
async function verifyMfaStep(_: FormState, form: FormData): Promise<FormState> {
  const ch = await pendingChallenge();
  if (!ch) redirect("/login?expired=1");
  const method = String(form.get("method") ?? "email");
  const raw = String(form.get("code") ?? "").trim();
  const [u] = await sql<{ school_id: number | null; totp_secret: string | null; totp_last_step: number }[]>`
    select school_id, totp_secret, totp_last_step from users where id = ${ch.userId}`;

  if (method === "app") {
    if (!u.totp_secret) return { error: "Authenticator app is not set up for this account." };
    if (raw.replace(/\D/g, "").length !== 6) return { fieldErrors: { code: ["Enter the six-digit code from your app."] } };
    const step = verifyTotp(u.totp_secret, raw, Number(u.totp_last_step));
    if (step === null) return failAttempt(ch.challengeId, "That code is not correct. Check the time on your phone and try again.");
    const [{ ok }] = await sql<{ ok: boolean }[]>`update users set totp_last_step = ${step} where id = ${ch.userId} and totp_last_step < ${step} returning true as ok`.then((r) => (r.length ? r : [{ ok: false }]));
    if (!ok) return failAttempt(ch.challengeId, "That code was already used. Wait for the next one.");
  } else if (method === "backup") {
    const code = normalizeBackupCode(raw);
    if (code.length !== 8) return { fieldErrors: { code: ["Enter one of your backup codes, like k7wq-3m9x."] } };
    const used = await sql`update backup_codes set used_at = now() where id = (
      select id from backup_codes where user_id = ${ch.userId} and used_at is null and code_hash = ${hashToken(code)} limit 1) returning id`;
    if (!used.length) return failAttempt(ch.challengeId, "That backup code is not valid or was already used.");
    await audit({ id: ch.userId, schoolId: u.school_id }, "auth.backup_code_used", "user", ch.userId, {}, "warning");
  } else {
    const code = raw.replace(/\D/g, "");
    if (code.length !== 6) return { fieldErrors: { code: ["Enter the six-digit code."] } };
    const res = await checkToken("otp", code, ch.userId);
    if (!res.ok) {
      if (res.reason === "too_many") return { error: "Too many incorrect codes. Request a new code." };
      if (res.reason === "expired") return { error: "This code has expired. Request a new code." };
      return failAttempt(ch.challengeId, "That code is not correct. Check it and try again.");
    }
    await consumeToken(res.tokenId);
  }

  await consumeToken(ch.challengeId);
  const jar = await cookies();
  jar.delete(MFA_COOKIE);
  jar.delete(DEMO_COOKIE);
  await createSession(ch.userId);
  await audit({ id: ch.userId, schoolId: u.school_id }, "auth.login", "user", ch.userId, { mfa: method });
  redirect(ch.next);
}

/** Send (or re-send) an email code and switch the code step to it. */
export async function resendMfa(): Promise<FormState> {
  return asAuth(() => resendMfaStep());
}
async function resendMfaStep(): Promise<FormState> {
  const ch = await pendingChallenge();
  if (!ch) redirect("/login?expired=1");
  const res = await issueEmailCode(ch.userId);
  if (!res.ok) return { error: res.error };
  return { ok: "A new code has been sent." };
}

export async function switchToEmailCode() {
  return asAuth(() => switchToEmailCodeStep());
}
async function switchToEmailCodeStep() {
  const ch = await pendingChallenge();
  if (!ch) redirect("/login?expired=1");
  const res = await issueEmailCode(ch.userId);
  redirect(res.ok ? "/verify?method=email&sent=1" : `/verify?method=email&wait=1`);
}

// ── Sign out ─────────────────────────────────────────────────────────
export async function logout() {
  await destroySession();
  redirect("/login?signedout=1");
}

// ── Forgot / reset password ──────────────────────────────────────────
export async function requestReset(_: FormState, form: FormData): Promise<FormState> {
  return asAuth(() => requestResetStep(_, form));
}
async function requestResetStep(_: FormState, form: FormData): Promise<FormState> {
  const identifier = String(form.get("email") ?? "").trim().toLowerCase();
  if (parseLoginIdentifier(identifier).kind === "invalid") return { fieldErrors: { email: ["Enter your email or SchoolPay student ID."] } };
  if (!(await limitByIp("reset", 10, 3600))) return { error: "Too many reset requests from this network. Try again in an hour." };
  const userId = await resolveLogin(identifier);
  // The link goes to the account's own contact email. Institutional addresses have no mailbox in SchoolPay,
  // so those accounts are reset by the school office re-issuing an activation link.
  const [user] = await sql<{ id: number; name: string; email: string; recent: boolean }[]>`
    select id, name, email, exists (select 1 from auth_tokens t where t.user_id = users.id and t.kind = 'reset' and t.created_at > now() - interval '60 seconds') as recent
    from users where id = ${userId ?? 0} and status not in ('disabled','suspended')
      and not exists (select 1 from user_identities i where i.value = lower(users.email))`;
  const email = user?.email ?? identifier;
  const message = "If an account exists for that email, a reset link is on its way. It expires in 30 minutes.";
  if (!user || user.recent) return { ok: message };
  const token = await createToken(user.id, "reset", 30);
  const link = `${await appUrl()}/reset-password?token=${token}`;
  const sent = await sendLinkEmail(email, user.name, "reset", link);
  await audit({ id: user.id, schoolId: null }, "auth.reset_requested", "user", user.id, { delivery: sent });
  // Demo mode (no email provider configured): show the link so the flow can be completed.
  return sent === "demo" && showCodesOnScreen(email) ? { ok: message, devLink: `/reset-password?token=${token}` } : { ok: message };
}

const resetSchema = z
  .object({
    token: z.string().min(10),
    password: z.string().min(10, "Use at least 10 characters.").regex(/[0-9]/, "Include at least one number.").regex(/[A-Za-z]/, "Include at least one letter."),
    confirm: z.string(),
  })
  .refine((d) => d.password === d.confirm, { path: ["confirm"], message: "Passwords do not match." });

export async function resetPassword(_: FormState, form: FormData): Promise<FormState> {
  return asAuth(() => resetPasswordStep(_, form));
}
async function resetPasswordStep(_: FormState, form: FormData): Promise<FormState> {
  const parsed = resetSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const res = await checkToken("reset", parsed.data.token);
  if (!res.ok) redirect("/reset-password/expired");
  const hash = await hashPassword(parsed.data.password);
  // The link reached the account's mailbox, so the address is verified as well.
  await together(async () => {
    await consumeToken(res.tokenId);
    await sql`update users set password_hash = ${hash}, status = case when status in ('locked','invited') then 'active' else status end,
      activated_at = coalesce(activated_at, case when status = 'invited' then now() end), email_verified_at = coalesce(email_verified_at, now()), failed_logins = 0, locked_until = null
      where id = ${res.userId}`;
    await sql`delete from sessions where user_id = ${res.userId}`;
    await forgetFailures(`login-fail:${res.userId}:`);
    await audit({ id: res.userId, schoolId: null }, "auth.password_reset", "user", res.userId);
  });
  const [u] = await sql<{ name: string }[]>`select name from users where id = ${res.userId}`;
  if (u) await tellOwner(res.userId, u.name, "Your password was changed", "The password for your School Pay account was just reset, and every device was signed out.");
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
  return asPublic(() => registerSchoolStep(_, form));
}
async function registerSchoolStep(_: FormState, form: FormData): Promise<FormState> {
  const parsed = registerSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const d = parsed.data;
  if (!(await limitByIp("register", 5, 3600))) return { error: "Too many requests from this network. Try again in an hour." };
  const [dup] = await sql`select 1 from signup_requests where email = ${d.email} and status in ('new','ready','needs_info')`;
  if (dup) return { error: "A request with this email is already being reviewed." };
  await sql`
    insert into signup_requests (school_name, contact_name, email, phone, city, students_estimate, plan_id)
    values (${d.school_name}, ${d.contact_name}, ${d.email}, ${d.phone}, ${d.city}, ${d.students_estimate}, ${d.plan_id ?? null})`;
  await sql`select notify_platform('New signup request', ${d.school_name + " · " + d.city}, '/platform/signup-requests')`;
  redirect("/register?submitted=1");
}

// ── Account activation (first sign-in) ─────────────────────────────
export async function activateAccount(_: FormState, form: FormData): Promise<FormState> {
  return asAuth(() => activateAccountStep(_, form));
}
async function activateAccountStep(_: FormState, form: FormData): Promise<FormState> {
  const parsed = resetSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors };
  if (!(await limitByIp("activate", 20, 3600))) return { error: "Too many attempts from this network. Try again in an hour." };
  const res = await checkToken("activate", parsed.data.token);
  if (!res.ok) redirect("/activate?expired=1");
  // Only accounts waiting for activation can be activated; a suspended or closed account stays closed.
  const hash = await hashPassword(parsed.data.password);
  const u = await together(async () => {
    const [u] = await sql<{ id: number; school_id: number | null }[]>`
      update users set password_hash = ${hash}, status = 'active', activated_at = now(), failed_logins = 0, locked_until = null
      where id = ${res.userId} and status = 'invited' returning id, school_id`;
    await consumeToken(res.tokenId);
    if (u) await sql`delete from sessions where user_id = ${u.id}`;
    return u;
  });
  if (!u) redirect("/activate?expired=1");
  await audit({ id: u.id, schoolId: u.school_id }, "auth.account_activated", "user", u.id, {}, "info");
  redirect("/login?activated=1");
}
