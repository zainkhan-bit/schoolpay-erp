import "server-only";
import { randomBytes, randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { asAuth, hashToken, SESSION_COOKIE, sql } from "./db";

export { hashToken, SESSION_COOKIE };
import { kickDeliveries } from "./delivery";
import { roleConfig, type Role } from "./roles";
import { effectiveSubscription, type SubscriptionState } from "./subscription-core";
import { todayISO } from "./format";

const SESSION_DAYS = 7;
/** Wrong passwords for one account from one network before that network has to wait. */
export const MAX_FAILED_LOGINS = 5;
/** Wrong passwords for one account from anywhere before the account itself is locked. */
export const MAX_FAILED_LOGINS_EVERYWHERE = 30;
export const LOCK_SECONDS = 900;

export type SessionUser = {
  id: number;
  name: string;
  email: string;
  role: Role;
  schoolId: number | null;
  schoolName: string | null;
  sessionId: string;
  /** Interface language and the school's subscription status, read with the session to save round trips. */
  locale: string;
  subscription: string | null;
  /** Effective subscription state (dates and grace period applied) and whether the school is read-only. */
  subscriptionState: SubscriptionState;
  readOnly: boolean;
  /** A personal email was proved, so the person can reset a forgotten password without anyone's help. */
  canRecover: boolean;
};

export async function hashPassword(pw: string) {
  return bcrypt.hash(pw, 10);
}
export async function verifyPassword(pw: string, hash: string) {
  return bcrypt.compare(pw, hash);
}

async function requestMeta() {
  const h = await headers();
  return {
    ua: h.get("user-agent")?.slice(0, 200) ?? "",
    ip: (h.get("x-forwarded-for") ?? "").split(",")[0]!.trim(),
  };
}

export async function createSession(userId: number) {
  const token = randomBytes(32).toString("hex");
  const { ua, ip } = await requestMeta();
  await asAuth(() => sql`
    insert into sessions (id, user_id, user_agent, ip, expires_at)
    values (${hashToken(token)}, ${userId}, ${ua}, ${ip}, now() + ${SESSION_DAYS + " days"}::interval)`);
  await asAuth(() => sql`update users set last_login_at = now(), failed_logins = 0 where id = ${userId}`);
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
}

/** Current signed-in user, or null. Cached for the duration of a request. */
export const getUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const id = hashToken(token);
  const [row] = await asAuth(() => sql<
    { id: number; name: string; email: string; role: Role; school_id: number | null; school_name: string | null; locale: string; subscription: string | null; renews_on: string | null; grace_days: number | null; school_status: string | null; stale: boolean; can_recover: boolean }[]
  >`
    select u.id, u.name, u.email, u.role, u.school_id, s.name as school_name, u.locale,
      sub.status as subscription, sub.renews_on::text as renews_on, sp.grace_days, s.status as school_status,
      se.last_seen_at < now() - interval '1 minute' as stale,
      exists (select 1 from user_emails e where e.user_id = u.id and e.kind = 'personal' and e.verified_at is not null) as can_recover
    from sessions se
    join users u on u.id = se.user_id
    left join schools s on s.id = u.school_id
    left join subscriptions sub on sub.school_id = u.school_id
    left join subscription_plans sp on sp.id = sub.plan_id
    left join school_settings ss on ss.school_id = u.school_id and ss.key = 'security'
    where se.id = ${id} and se.expires_at > now() and u.status = 'active' and (u.access_expires_on is null or u.access_expires_on >= current_date) and coalesce(s.status, 'active') <> 'suspended'
      and (ss.value->>'sessionTimeoutMinutes' is null or se.last_seen_at > now() - make_interval(mins => (ss.value->>'sessionTimeoutMinutes')::int))`);
  if (!row) return null;
  // touch at most once a minute, and only spend the round trip when it is due
  if (row.stale) await asAuth(() => sql`update sessions set last_seen_at = now() where id = ${id}`);
  // send queued email and WhatsApp alerts once this response is out
  await kickDeliveries().catch(() => {});
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    schoolId: row.school_id,
    schoolName: row.school_name,
    sessionId: id,
    locale: row.locale,
    subscription: row.subscription,
    canRecover: row.can_recover,
    ...(() => {
      const e = effectiveSubscription({ status: row.subscription, renewsOn: row.renews_on, graceDays: row.grace_days ?? 7, schoolStatus: row.school_status, today: todayISO() });
      return { subscriptionState: e.state, readOnly: row.school_id !== null && e.readOnly };
    })(),
  };
});

/** Require a signed-in user with one of `roles`; otherwise redirect. */
export async function requireUser(roles?: Role[]): Promise<SessionUser> {
  const user = await getUser();
  if (!user) redirect((await cookies()).get(SESSION_COOKIE) ? "/session-expired" : "/login");
  if (roles && !roles.includes(user.role)) redirect("/forbidden");
  return user;
}

/**
 * Same as requireUser but also guarantees a school tenant. Inside a server action (a write), a school whose
 * subscription has lapsed past its grace period is read-only: the action is refused centrally here, so no
 * individual action can forget the check. Reading and exporting keep working; nothing is deleted.
 * Billing actions pass `allowLapsed` so the school can renew.
 */
/** A form being sent: by the page's JavaScript (its own header), or by the browser itself before that has loaded. */
async function sendsForm() {
  const h = await headers();
  return h.has("next-action") || /^(multipart\/form-data|application\/x-www-form-urlencoded)/i.test(h.get("content-type") ?? "");
}
export async function requireSchoolUser(roles?: Role[], opts: { allowLapsed?: boolean } = {}) {
  const user = await requireUser(roles);
  if (!user.schoolId) redirect(roleConfig[user.role].home);
  if (user.readOnly && !opts.allowLapsed && (await sendsForm())) redirect("/subscription-lapsed");
  return user as SessionUser & { schoolId: number };
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await asAuth(() => sql`delete from sessions where id = ${hashToken(token)}`);
  jar.delete(SESSION_COOKIE);
}

/** `verify` proves a personal email, `verify_mailbox` a school mailbox, `recover` is a new password with a guardian's or the school's help. */
export type TokenKind = "reset" | "verify" | "verify_mailbox" | "otp" | "mfa" | "activate" | "recover";
/** The address a link was sent to, and who asked for it on the account's behalf. */
type TokenOrigin = { email?: string; issuedBy?: number; via?: "guardian" | "office" };

export async function createToken(userId: number, kind: TokenKind, minutes: number, db: typeof sql | import("postgres").TransactionSql = sql, from: TokenOrigin = {}) {
  const token = kind === "otp" ? String(randomInt(100000, 999999)) : randomBytes(24).toString("hex");
  await db`update auth_tokens set used_at = now() where user_id = ${userId} and kind = ${kind} and used_at is null`;
  await db`
    insert into auth_tokens (user_id, kind, token, expires_at, email, issued_by, via)
    values (${userId}, ${kind}, ${hashToken(token)}, now() + ${minutes + " minutes"}::interval, ${from.email ?? null}, ${from.issuedBy ?? null}, ${from.via ?? null})`;
  return token;
}

export type TokenCheck = { ok: true; userId: number; tokenId: number; email: string | null; issuedBy: number | null; via: "guardian" | "office" | null } | { ok: false; reason: "invalid" | "expired" | "used" | "too_many" };

export const checkToken = (kind: TokenKind, token: string, userId?: number) => asAuth(() => findToken(kind, token, userId));

async function findToken(kind: TokenKind, token: string, userId?: number): Promise<TokenCheck> {
  const rows = await sql<{ id: number; user_id: number; expires_at: Date; used_at: Date | null; attempts: number; email: string | null; issued_by: number | null; via: "guardian" | "office" | null }[]>`
    select id, user_id, expires_at, used_at, attempts, email, issued_by, via from auth_tokens
    where kind = ${kind} and token = ${hashToken(token)} ${userId ? sql`and user_id = ${userId}` : sql``}
    order by id desc limit 1`;
  const t = rows[0];
  if (!t) {
    if (userId && kind === "otp") {
      const [latest] = await sql<{ id: number; attempts: number }[]>`
        update auth_tokens set attempts = attempts + 1
        where id = (select id from auth_tokens where user_id = ${userId} and kind = 'otp' and used_at is null order by id desc limit 1)
        returning id, attempts`;
      if (latest && latest.attempts >= 5) return { ok: false, reason: "too_many" };
    }
    return { ok: false, reason: "invalid" };
  }
  if (t.used_at) return { ok: false, reason: "used" };
  if (t.expires_at < new Date()) return { ok: false, reason: "expired" };
  if (t.attempts >= 5) return { ok: false, reason: "too_many" };
  return { ok: true, userId: t.user_id, tokenId: t.id, email: t.email, issuedBy: t.issued_by, via: t.via };
}

export async function consumeToken(tokenId: number) {
  await asAuth(() => sql`update auth_tokens set used_at = now() where id = ${tokenId}`);
}
/** Uses a link up and says whether this request was the one that did: of two at the same moment only one goes on. */
export async function claimToken(tokenId: number) {
  return (await asAuth(() => sql`update auth_tokens set used_at = now() where id = ${tokenId} and used_at is null and expires_at > now() returning id`)).length === 1;
}

/** Write an audit-log entry for the current user. */
export async function audit(
  user: { id: number | null; schoolId: number | null } | null,
  action: string,
  entity = "",
  entityId: string | number = "",
  details: Record<string, unknown> = {},
  severity: "info" | "warning" | "critical" = "info",
) {
  const { ip } = await requestMeta().catch(() => ({ ip: "" }));
  await sql`
    insert into audit_log (school_id, user_id, action, entity, entity_id, details, severity, ip)
    values (${user?.schoolId ?? null}, ${user?.id ?? null}, ${action}, ${entity}, ${String(entityId)}, ${sql.json(details as never)}, ${severity}, ${ip})`;
}
