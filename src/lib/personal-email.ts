import "server-only";
import { after } from "next/server";
import { z } from "zod";
import { audit, claimToken, createToken, type SessionUser, type TokenKind } from "./auth";
import { asAuth, sql, together } from "./db";
import { appUrl, mailEnabled, sendAddressInUseEmail, sendSecurityEmail, sendVerifyEmail, showCodesOnScreen } from "./mailer";
import { rateLimit } from "./rate-limit";

/**
 * Addresses a person has proved: a personal email, which can recover the account, and a school mailbox, which only gets alerts.
 * What someone signs in with (users.email, user_identities) says nothing about a mailbox. See docs/ACCOUNT_RECOVERY.md.
 */
export type EmailKind = "personal" | "mailbox";
const TOKEN: Record<EmailKind, TokenKind> = { personal: "verify", mailbox: "verify_mailbox" };
const LINK_MINUTES = 24 * 60;
const RESEND_SECONDS = 60, LINKS_PER_HOUR = 6;

export type AccountEmails = {
  /** What the school issued to sign in with. */
  studentId: string | null; schoolAddresses: string[];
  /** The email the account was created with, when it isn't one of those. */
  signInEmail: string | null;
  personal: string | null; personalPending: string | null; mailbox: string | null; mailboxPending: string | null;
};
export async function accountEmails(userId: number): Promise<AccountEmails> {
  const [[u], own] = await Promise.all([
    sql<{ email: string; uid: string | null; schoolAddresses: string[] }[]>`
      select u.email, student_uid_of(u.id) as uid, array(select value from user_identities i where i.user_id = u.id and i.status = 'active' order by id) as "schoolAddresses"
      from users u where u.id = ${userId}`,
    sql<{ kind: EmailKind; address: string; verified: boolean }[]>`select kind, address, verified_at is not null as verified from user_emails where user_id = ${userId}`,
  ]);
  const find = (kind: EmailKind, verified: boolean) => own.find((e) => e.kind === kind && e.verified === verified)?.address ?? null;
  const email = u.email.toLowerCase();
  return {
    studentId: u.uid, schoolAddresses: u.schoolAddresses, signInEmail: u.schoolAddresses.includes(email) || /\.(invalid|local)$/.test(email) ? null : email,
    personal: find("personal", true), personalPending: find("personal", false), mailbox: find("mailbox", true), mailboxPending: find("mailbox", false),
  };
}

/** Where security messages and codes for this account go, or null when it has no real mailbox. Works in sign-in and for the person themselves. */
export async function contactEmail(userId: number): Promise<string | null> {
  const [r] = await sql<{ address: string | null }[]>`select contact_email(${userId}) as address`;
  return r?.address ?? null;
}
/** Tells the account's owner about a change to their sign-in, after the answer is out. Accounts without a mailbox are skipped. */
export async function tellOwner(userId: number, name: string, what: string, detail: string, to?: string | null) {
  const address = to === undefined ? await asAuth(() => contactEmail(userId)) : to;
  if (address) after(() => sendSecurityEmail(address, name, what, detail));
}

export type EmailRequest = { ok: true; devLink?: string } | { ok: false; reason: "invalid" | "school_domain" | "school_id" | "same" | "limit" | "wait" | "no_mail" | "nothing"; seconds?: number };

/** Keeps the address as waiting and mails its link. The address in use until now stays in use. */
export async function requestEmail(user: SessionUser, kind: EmailKind, raw: string): Promise<EmailRequest> {
  const parsed = z.email().max(160).safeParse(raw.trim().toLowerCase());
  if (!parsed.success || /\.(invalid|local)$/.test(parsed.data)) return { ok: false, reason: "invalid" };
  const address = parsed.data, now = await accountEmails(user.id);
  if (kind === "personal" && now.schoolAddresses.includes(address)) return { ok: false, reason: "school_id" };
  if (kind === "mailbox" && !(await mailboxAllowed(user, address))) return { ok: false, reason: "school_domain" };
  if ((kind === "personal" ? now.personal : now.mailbox) === address) return { ok: false, reason: "same" };
  return send(user, kind, address, false);
}

/** A school mailbox has to be on the domain the school proved. */
async function mailboxAllowed(user: SessionUser, address: string) {
  const [r] = await sql<{ ok: boolean }[]>`select mailbox_allowed(${user.schoolId}, ${address}) as ok`;
  return r.ok;
}

/** A new link for the address that is waiting; the earlier link stops working. */
export async function resendEmail(user: SessionUser, kind: EmailKind): Promise<EmailRequest> {
  const now = await accountEmails(user.id), address = kind === "personal" ? now.personalPending : now.mailboxPending;
  return address ? send(user, kind, address, true) : { ok: false, reason: "nothing" };
}

async function send(user: SessionUser, kind: EmailKind, address: string, again: boolean): Promise<EmailRequest> {
  const onScreen = showCodesOnScreen(address);
  if (!mailEnabled() && !onScreen) return { ok: false, reason: "no_mail" };
  const [recent] = await sql<{ wait: number; hour: number }[]>`
    select coalesce(ceil(extract(epoch from max(created_at) + make_interval(secs => ${RESEND_SECONDS}) - now()))::int, 0) as wait, count(*)::int as hour
    from auth_tokens where user_id = ${user.id} and kind in ('verify','verify_mailbox') and created_at > now() - interval '1 hour'`;
  if (recent.hour >= LINKS_PER_HOUR) return { ok: false, reason: "limit" };
  if (again && recent.wait > 0) return { ok: false, reason: "wait", seconds: recent.wait };
  // Nobody can fill a stranger's mailbox from many accounts.
  if (!(await rateLimit(`verify-to:${address}`, 5, 3600))) return { ok: false, reason: "limit" };
  const [{ taken, schoolId }] = await sql<{ taken: boolean; schoolId: boolean }[]>`select email_used_by_other(${address}, ${user.id}) as taken, is_school_sign_in(${address}) as "schoolId"`;
  const token = await together(async () => {
    await sql`delete from user_emails where user_id = ${user.id} and kind = ${kind} and verified_at is null`;
    await sql`insert into user_emails (user_id, kind, address) values (${user.id}, ${kind}, ${address})`;
    await audit(user, again ? `account.${kind}_email_resent` : `account.${kind}_email_requested`, "user", user.id);
    return createToken(user.id, TOKEN[kind], LINK_MINUTES, sql, { email: address });
  });
  // The person sees the same answer when the address belongs to someone else. Only its owner learns that.
  const path = `/confirm-email?token=${token}`, base = await appUrl();
  after(async () => {
    if (!taken) await sendVerifyEmail(address, user.name, `${base}${path}`, kind === "mailbox");
    else if (!schoolId) await sendAddressInUseEmail(address);
  });
  return { ok: true, devLink: onScreen && !taken ? path : undefined };
}

export async function forgetPending(user: SessionUser, kind: EmailKind) {
  await together(async () => {
    await sql`delete from user_emails where user_id = ${user.id} and kind = ${kind} and verified_at is null`;
    await sql`update auth_tokens set used_at = now() where user_id = ${user.id} and kind = ${TOKEN[kind]} and used_at is null`;
    await audit(user, `account.${kind}_email_cancelled`, "user", user.id);
  });
}

export type Confirmed = { ok: true; kind: EmailKind } | { ok: false; reason: "used" | "taken" };
class Stale extends Error {}
/** The link was opened by its owner and confirmed: the waiting address takes the place of the old one. */
export async function confirmEmail(user: SessionUser, kind: EmailKind, tokenId: number, address: string): Promise<Confirmed> {
  const before = await accountEmails(user.id), told = kind === "personal" ? await contactEmail(user.id) : before.mailbox;
  if (kind === "mailbox" && !(await mailboxAllowed(user, address))) return { ok: false, reason: "taken" };
  try {
    // One transaction: a link is only used up when the address was really taken over.
    await asAuth(() => together(async () => {
      if (!(await claimToken(tokenId))) throw new Stale();
      const [waiting] = await sql<{ id: number }[]>`select id from user_emails where user_id = ${user.id} and kind = ${kind} and address = ${address} and verified_at is null for update`;
      if (!waiting) throw new Stale();
      await sql`delete from user_emails where user_id = ${user.id} and kind = ${kind} and verified_at is not null`;
      await sql`update user_emails set verified_at = now() where id = ${waiting.id}`;
      // Reset links and sign-in codes that went to the old address stop working.
      if (kind === "personal") await sql`update auth_tokens set used_at = now() where user_id = ${user.id} and kind in ('reset','otp') and used_at is null`;
      await audit(user, `account.${kind}_email_verified`, "user", user.id, { replaced: Boolean(kind === "personal" ? before.personal : before.mailbox) }, "warning");
    }));
  } catch (e) {
    if (e instanceof Stale) return { ok: false, reason: "used" };
    if ((e as { code?: string }).code === "23505") return { ok: false, reason: "taken" };
    throw e;
  }
  const what = kind === "personal" ? "personal email" : "school mailbox";
  if (told && told !== address) await tellOwner(user.id, user.name, `Your ${what} was changed`, `A different ${what} was confirmed for your School Pay account. ${kind === "personal" ? "Password reset links and sign-in codes no longer come to this address." : "Alerts no longer come to this address."}`, told);
  return { ok: true, kind };
}
