import "server-only";
import { audit, checkToken, claimToken, createToken, type SessionUser, type TokenCheck } from "./auth";
import { asAuth, sql, together, withSchool } from "./db";
import { appUrl, sendLinkEmail, showCodesOnScreen } from "./mailer";
import { tellOwner } from "./personal-email";
import { forgetFailures } from "./rate-limit";

/**
 * The ways back into an account whose password is forgotten (docs/ACCOUNT_RECOVERY.md): a link to the person's own proved email, or a link
 * made by their guardian or their school. Whoever helps never sees the password and never gets the account's session.
 */
export const RESET_MINUTES = 30;
export const RECOVER_MINUTES = { guardian: 15, office: 24 * 60 } as const;
const PER_HOUR = 6;

/** Mails a reset link to the account's proved personal email. Invitations are links of the same kind without an address, and don't count as requests. Says nothing about whether it did; the audit log has the delivery. */
export async function sendReset(userId: number): Promise<{ devLink?: string }> {
  return asAuth(async () => {
    const [u] = await sql<{ name: string; school_id: number | null; email: string; recent: boolean }[]>`
      select u.name, u.school_id, e.address as email,
        (select coalesce(max(t.created_at) > now() - interval '60 seconds', false) or count(*) >= ${PER_HOUR} from auth_tokens t where t.user_id = u.id and t.kind = 'reset' and t.email is not null and t.created_at > now() - interval '1 hour') as recent
      from users u join user_emails e on e.user_id = u.id and e.kind = 'personal' and e.verified_at is not null left join schools s on s.id = u.school_id
      where u.id = ${userId} and u.status in ('active','locked') and (u.access_expires_on is null or u.access_expires_on >= current_date) and coalesce(s.status, 'active') <> 'suspended'`;
    if (!u || u.recent) return {};
    const token = await createToken(userId, "reset", RESET_MINUTES, sql, { email: u.email });
    const sent = await sendLinkEmail(u.email, u.name, "reset", `${await appUrl()}/reset-password?token=${token}`);
    await audit({ id: userId, schoolId: u.school_id }, "auth.reset_requested", "user", userId, { delivery: sent });
    return sent === "demo" && showCodesOnScreen(u.email) ? { devLink: `/reset-password?token=${token}` } : {};
  });
}
/** Whether a reset request for this account may show its link on the page: only on demo servers, for made-up addresses. */
export async function resetShownOnScreen(userId: number) {
  const [e] = await asAuth(() => sql<{ address: string }[]>`select address from user_emails where user_id = ${userId} and kind = 'personal' and verified_at is not null`);
  return Boolean(e && showCodesOnScreen(e.address));
}

type Open = Extract<TokenCheck, { ok: true }>;
/**
 * A link that may still set a password. A reset link stops when the address it went to is no longer the account's; a link without an
 * address is an invitation and only opens an account that nobody signed in to yet (a new school's first administrator is active from the start). A guardian's or the school's link asks again whether they may.
 */
export async function openLink(kind: "reset" | "recover", token: string): Promise<Open | null> {
  const res = token ? await checkToken(kind, token) : null;
  return res?.ok && (await stillAllowed(kind, res)) ? res : null;
}
const stillAllowed = (kind: "reset" | "recover", t: Open) => asAuth(async () => {
  const [r] = kind === "recover"
    ? await sql<{ ok: boolean }[]>`select recovery_allowed(${t.via}, ${t.issuedBy}, ${t.userId}) as ok`
    : t.email ? await sql<{ ok: boolean }[]>`select exists (select 1 from user_emails where user_id = ${t.userId} and kind = 'personal' and address = ${t.email} and verified_at is not null) as ok`
    : await sql<{ ok: boolean }[]>`select status = 'invited' or (status = 'active' and last_login_at is null) as ok from users where id = ${t.userId}`;
  return Boolean(r?.ok);
});

/** Sets the password and ends every session and every other open link or code. Two-step verification stays as it is. */
export async function finishLink(kind: "reset" | "recover", token: string, passwordHash: string): Promise<boolean> {
  const t = await openLink(kind, token);
  if (!t) return false;
  const u = await asAuth(() => together(async () => {
    // Claimed first, then asked again: a relationship that ended in the meantime stops it here.
    if (!(await claimToken(t.tokenId)) || !(await stillAllowed(kind, t))) return null;
    const [u] = await sql<{ name: string; school_id: number | null }[]>`
      update users set password_hash = ${passwordHash}, status = case when status in ('locked','invited') then 'active' else status end,
        activated_at = coalesce(activated_at, case when status = 'invited' then now() end), failed_logins = 0, locked_until = null
      where id = ${t.userId} and status in ('active','locked','invited') returning name, school_id`;
    if (!u) return null;
    await sql`delete from sessions where user_id = ${t.userId}`;
    await sql`update auth_tokens set used_at = now() where user_id = ${t.userId} and kind in ('reset','recover','mfa','otp') and used_at is null`;
    const [by] = t.issuedBy ? await sql<{ name: string }[]>`select name from users where id = ${t.issuedBy}` : [];
    await audit({ id: t.userId, schoolId: u.school_id }, kind === "reset" ? "auth.password_reset" : "account.recovery_completed", "user", t.userId, kind === "reset" ? {} : { via: t.via, helped_by: t.issuedBy }, kind === "reset" ? "info" : "warning");
    return { ...u, by: by?.name ?? null };
  }));
  if (!u) return false;
  await forgetFailures(`login-fail:${t.userId}:`);
  const how = kind === "reset" ? "with a reset link" : t.via === "guardian" ? `with the help of your guardian ${u.by}` : `with a link from ${u.by} at your school`;
  await tellOwner(t.userId, u.name, "Your password was changed", `The password for your School Pay account was just changed ${how}, and every device was signed out.`);
  if (kind === "recover" && u.school_id) await withSchool(u.school_id, () => sql`
    insert into notifications (user_id, title, body, link, category) values
      (${t.userId}, 'Your password was changed', ${`It was changed ${how}. If this was not you, tell your school office.`}, '/account#password', 'general'),
      (${t.issuedBy}, 'Password changed', ${`${u.name} chose a new password with the link you made.`}, '', 'general')`);
  return true;
}

/** Makes the link for someone else's account, when this person may do that now. The caller hands it over; it is never stored or mailed. */
export async function startRecovery(issuer: SessionUser, userId: number, via: "guardian" | "office", details: Record<string, unknown>): Promise<{ ok: true; path: string } | { ok: false; reason: "not_allowed" | "limit" }> {
  const [r] = await sql<{ ok: boolean; hour: number; school_id: number | null }[]>`
    select recovery_allowed(${via}, ${issuer.id}, ${userId}) as ok, (select school_id from users where id = ${userId}) as school_id,
      (select count(*) from auth_tokens where user_id = ${userId} and kind = 'recover' and created_at > now() - interval '1 hour')::int as hour`;
  if (!r.ok) return { ok: false, reason: "not_allowed" };
  if (r.hour >= PER_HOUR) return { ok: false, reason: "limit" };
  const token = await asAuth(() => together(async () => {
    const token = await createToken(userId, "recover", RECOVER_MINUTES[via], sql, { issuedBy: issuer.id, via });
    await audit({ id: issuer.id, schoolId: r.school_id }, "account.recovery_started", "user", userId, { via, ...details }, "warning");
    return token;
  }));
  return { ok: true, path: `/recover?token=${token}` };
}
