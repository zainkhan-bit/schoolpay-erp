"use server";

import { redirect } from "next/navigation";
import { audit, hashToken, requireUser, verifyPassword } from "@/lib/auth";
import { sql } from "@/lib/db";
import { sendSecurityEmail } from "@/lib/mailer";
import { generateBackupCodes, generateTotpSecret, normalizeBackupCode, verifyTotp } from "@/lib/totp";

export type CodesState = { error?: string; codes?: string[] } | undefined;

async function storeBackupCodes(userId: number) {
  const codes = generateBackupCodes();
  await sql`delete from backup_codes where user_id = ${userId}`;
  await sql`insert into backup_codes ${sql(codes.map((c) => ({ user_id: userId, code_hash: hashToken(normalizeBackupCode(c)) })))}`;
  return codes;
}

async function passwordOk(userId: number, password: string) {
  const [u] = await sql<{ password_hash: string }[]>`select password_hash from users where id = ${userId}`;
  return Boolean(u) && (await verifyPassword(password, u.password_hash));
}

/** Step 1: make a new secret for the QR code. Nothing changes for sign-in until the code is confirmed. */
export async function startAuthenticatorSetup() {
  const user = await requireUser();
  await sql`update users set totp_pending_secret = ${generateTotpSecret()} where id = ${user.id}`;
  redirect("/account/authenticator");
}

/** Step 2: the first code from the app proves it was scanned; then the app is switched on and backup codes are made. */
export async function confirmAuthenticator(_: CodesState, form: FormData): Promise<CodesState> {
  const user = await requireUser();
  const [u] = await sql<{ totp_pending_secret: string | null }[]>`select totp_pending_secret from users where id = ${user.id}`;
  if (!u?.totp_pending_secret) return { error: "Setup expired. Start again." };
  const step = verifyTotp(u.totp_pending_secret, String(form.get("code") ?? ""));
  if (step === null) return { error: "That code is not correct. Make sure the time on your phone is set automatically, then try the newest code." };
  await sql`
    update users set totp_secret = totp_pending_secret, totp_pending_secret = null, totp_enabled_at = now(), totp_last_step = ${step}, mfa_enabled = true
    where id = ${user.id}`;
  const codes = await storeBackupCodes(user.id);
  await audit(user, "account.authenticator_enabled", "user", user.id, {}, "warning");
  await sendSecurityEmail(user.email, user.name, "Authenticator app turned on", "Sign-ins to your School Pay account now ask for a code from your authenticator app.");
  return { codes };
}

export async function disableAuthenticator(_: CodesState, form: FormData): Promise<CodesState> {
  const user = await requireUser();
  if (!(await passwordOk(user.id, String(form.get("password") ?? "")))) return { error: "Your password is incorrect." };
  await sql`update users set totp_secret = null, totp_pending_secret = null, totp_enabled_at = null where id = ${user.id}`;
  await sql`delete from backup_codes where user_id = ${user.id}`;
  await audit(user, "account.authenticator_disabled", "user", user.id, {}, "warning");
  await sendSecurityEmail(user.email, user.name, "Authenticator app turned off", "Your authenticator app will no longer be asked for when you sign in.");
  redirect("/account?saved=mfa#security");
}

export async function regenerateBackupCodes(_: CodesState, form: FormData): Promise<CodesState> {
  const user = await requireUser();
  if (!(await passwordOk(user.id, String(form.get("password") ?? "")))) return { error: "Your password is incorrect." };
  const [u] = await sql<{ on: boolean }[]>`select totp_enabled_at is not null as on from users where id = ${user.id}`;
  if (!u?.on) return { error: "Set up an authenticator app first." };
  const codes = await storeBackupCodes(user.id);
  await audit(user, "account.backup_codes_regenerated", "user", user.id, {}, "warning");
  return { codes };
}

export async function signOutOtherDevices() {
  const user = await requireUser();
  const gone = await sql`delete from sessions where user_id = ${user.id} and id <> ${user.sessionId} returning id`;
  await audit(user, "account.signed_out_others", "user", user.id, { devices: gone.length });
  redirect("/account?saved=others#security");
}
