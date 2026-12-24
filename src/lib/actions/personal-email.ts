"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { checkToken, requireUser, verifyPassword } from "../auth";
import { sql } from "../db";
import { confirmEmail, forgetPending, requestEmail, resendEmail, type EmailKind, type EmailRequest } from "../personal-email";
import { rateLimit } from "../rate-limit";

export type EmailState = { error?: string; field?: "address" | "password"; ok?: string; devLink?: string } | undefined;
const kindOf = (form: FormData): EmailKind => (form.get("kind") === "mailbox" ? "mailbox" : "personal");

const SAY: Record<Exclude<EmailRequest, { ok: true }>["reason"], string> = {
  invalid: "Enter a full email address, like name@example.com.",
  school_domain: "Enter a mailbox on your school’s own email domain.",
  school_id: "That is your school sign-in ID, not a mailbox. Enter an address where you read your email.",
  same: "This address is already verified for your account.",
  limit: "Too many links were sent. Try again in an hour.",
  wait: "A link was just sent.",
  no_mail: "Email is not set up on this server yet, so no link can be sent. Try again later.",
  nothing: "There is no address waiting to be verified.",
};
function answer(res: EmailRequest): EmailState {
  revalidatePath("/account", "layout");
  if (res.ok) return { ok: "We sent a link to that address. Open it within 24 hours while you are signed in. Your current address stays in use until then.", devLink: res.devLink };
  return { error: res.reason === "wait" ? `A link was just sent. You can ask for another one in ${res.seconds} seconds.` : SAY[res.reason], field: ["invalid", "school_id", "school_domain", "same"].includes(res.reason) ? "address" : undefined };
}

/** Adds or changes an address. The password is asked every time, so an unlocked screen isn't enough to take an account over. */
export async function saveEmail(_: EmailState, form: FormData): Promise<EmailState> {
  const user = await requireUser();
  if (!(await rateLimit(`password-change:${user.id}`, 10, 3600))) return { error: "Too many tries. Try again in an hour." };
  const [u] = await sql<{ password_hash: string }[]>`select password_hash from users where id = ${user.id}`;
  if (!(await verifyPassword(String(form.get("password") ?? ""), u.password_hash))) return { error: "Your password is incorrect.", field: "password" };
  return answer(await requestEmail(user, kindOf(form), String(form.get("address") ?? "")));
}
export async function resendEmailLink(_: EmailState, form: FormData): Promise<EmailState> {
  return answer(await resendEmail(await requireUser(), kindOf(form)));
}
export async function cancelEmail(form: FormData) {
  const kind = kindOf(form);
  await forgetPending(await requireUser(), kind);
  redirect(kind === "mailbox" ? "/account/notifications?saved=1" : "/account?saved=email_cancelled#email");
}

/** The button on the page the link opens. Opening the link alone changes nothing, because mail scanners open links too. */
export async function confirmEmailLink(form: FormData) {
  const user = await requireUser(), kind = kindOf(form);
  const token = String(form.get("token") ?? ""), res = await checkToken(kind === "mailbox" ? "verify_mailbox" : "verify", token);
  if (!res.ok || res.userId !== user.id || !res.email) redirect("/confirm-email?problem=used");
  const done = await confirmEmail(user, kind, res.tokenId, res.email);
  if (!done.ok) redirect(`/confirm-email?problem=${done.reason}`);
  revalidatePath("/", "layout");
  redirect(kind === "mailbox" ? "/account/notifications?mailbox=1" : "/account?saved=email#email");
}

/** "Not now" on the reminder: it comes back after two weeks. */
export async function hideEmailReminder() {
  const user = await requireUser();
  (await cookies()).set("sp_email_later", String(user.id), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 14 * 86400 });
  revalidatePath("/", "layout");
}
