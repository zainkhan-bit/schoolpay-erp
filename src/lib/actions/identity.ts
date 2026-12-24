"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "../auth";
import { sql, together } from "../db";
import { keepLink } from "../flash-link";
import { ensureInstitutionalEmail, issueActivation, unusablePassword } from "../identity";
import { normalizeDomain, validAdmissionFormat } from "../identity-core";
import { appUrl, sendLinkEmail } from "../mailer";
import { forgetFailures, rateLimit } from "../rate-limit";
import { hasDomainRecord, MAILBOX_PROVIDERS } from "../school-domain";
import { saveSetting } from "../settings";

const admin = () => requireSchoolUser(["school_admin"]);
const back = (studentId: number, q: string) => `/admin/students/${studentId}?${q}#accounts`;

/** Activation link, emailed when the account has a real (non-institutional) mailbox. */
async function deliverActivation(userId: number, token: string) {
  const [u] = await sql<{ email: string; name: string; school: string | null; institutional: boolean }[]>`
    select u.email, u.name, s.name as school, exists (select 1 from user_identities i where i.value = lower(u.email)) as institutional
    from users u left join schools s on s.id = u.school_id where u.id = ${userId}`;
  if (!u || u.institutional) return "printed" as const;
  return sendLinkEmail(u.email, u.name, "invite", `${await appUrl()}/activate?token=${token}`, u.school);
}

/** Student portal account: created on first issue, then each issue sends a fresh one-time activation link. */
export async function issueStudentAccount(studentId: number) {
  const user = await admin();
  const [s] = await sql<{ id: number; user_id: number | null; full_name: string; status: string; user_status: string | null }[]>`
    select s.id, s.user_id, s.full_name, s.status, u.status as user_status from students s left join users u on u.id = s.user_id
    where s.id = ${studentId} and s.school_id = ${user.schoolId}`;
  if (!s) redirect("/admin/students");
  if (s.status !== "active") redirect(back(studentId, "account_error=inactive"));
  if (s.user_status && s.user_status !== "invited") redirect(back(studentId, "account_error=already_active"));
  const userId = await sql.begin(async (tx) => {
    if (s.user_id) return s.user_id;
    const [{ uid }] = await tx<{ uid: string }[]>`select l.uid from students st join learners l on l.id = st.learner_id where st.id = ${studentId}`;
    const [{ dom }] = await tx<{ dom: string }[]>`select coalesce(nullif(email_domain, ''), slug || '.schoolpay.pk') as dom from schools where id = ${user.schoolId}`;
    const [u] = await tx<{ id: number }[]>`
      insert into users (school_id, name, email, password_hash, role, status) values (${user.schoolId}, ${s.full_name}, ${`${uid}@students.${dom}`}, ${await unusablePassword()}, 'student', 'invited') returning id`;
    await tx`update students set user_id = ${u.id} where id = ${studentId}`;
    await ensureInstitutionalEmail(u.id, tx);
    return u.id;
  });
  const token = await issueActivation(userId);
  const delivery = await deliverActivation(userId, token);
  await audit(user, s.user_id ? "account.activation_reissued" : "account.student_created", "user", userId, { studentId, delivery }, "warning");
  revalidatePath(`/admin/students/${studentId}`);
  await keepLink(`student-${studentId}`, `/activate?token=${token}`);
  redirect(back(studentId, "activation=student"));
}

/**
 * Parent portal account for the student's guardian. One account per family: brothers and sisters share the guardian,
 * so the same login sees every child. Uses the guardian's own email when it is free, otherwise a parents.<domain> address.
 */
export async function issueParentAccount(studentId: number) {
  const user = await admin();
  const [g] = await sql<{ guardian_id: number; user_id: number | null; name: string; email: string; user_status: string | null }[]>`
    select g.id as guardian_id, g.user_id, g.name, lower(g.email) as email, u.status as user_status
    from students s join guardians g on g.id = s.guardian_id left join users u on u.id = g.user_id
    where s.id = ${studentId} and s.school_id = ${user.schoolId}`;
  if (!g) redirect(back(studentId, "account_error=no_guardian"));
  if (g.user_status && g.user_status !== "invited") redirect(back(studentId, "account_error=already_active"));
  const userId = await sql.begin(async (tx) => {
    if (g.user_id) return g.user_id;
    const personal = g.email && z.email().safeParse(g.email).success && !(await tx<{ taken: boolean }[]>`select email_in_use(${g.email}) as taken`)[0].taken
      ? g.email : null;
    const [u] = await tx<{ id: number }[]>`
      insert into users (school_id, name, email, password_hash, role, status)
      values (${user.schoolId}, ${g.name}, ${personal ?? `pending-${g.guardian_id}-${Date.now()}@invalid.local`}, ${await unusablePassword()}, 'parent', 'invited') returning id`;
    const address = await ensureInstitutionalEmail(u.id, tx);
    if (!personal) await tx`update users set email = ${address} where id = ${u.id}`;
    await tx`update guardians set user_id = ${u.id} where id = ${g.guardian_id}`;
    return u.id;
  });
  const token = await issueActivation(userId);
  const delivery = await deliverActivation(userId, token);
  await audit(user, g.user_id ? "account.activation_reissued" : "account.parent_created", "user", userId, { studentId, delivery }, "warning");
  revalidatePath(`/admin/students/${studentId}`);
  await keepLink(`student-${studentId}`, `/activate?token=${token}`);
  redirect(back(studentId, "activation=parent"));
}

/** Suspend (temporary, reversible), close (deactivate) or reactivate any account of this school except your own. */
export async function setAccountStatus(userId: number, status: "active" | "suspended" | "disabled", form: FormData) {
  const user = await admin();
  const reason = String(form.get("reason") ?? "").trim().slice(0, 200);
  const returnTo = String(form.get("back") ?? "");
  const target = /^\/admin\/(students\/\d+|users)$/.test(returnTo) ? returnTo : "/admin/users";
  if (userId === user.id) redirect(`${target}?account_error=self#accounts`);
  if (status !== "active" && reason.length < 3) redirect(`${target}?account_error=reason#accounts`);
  const u = await together(async () => {
    const [u] = await sql<{ id: number; status: string }[]>`
    update users set status = ${status}, status_reason = ${status === "active" ? "" : reason}, failed_logins = 0, locked_until = null
    where id = ${userId} and school_id = ${user.schoolId} and status in ('active','suspended','disabled','locked') returning id, status`;
    if (u && status !== "active") await sql`delete from sessions where user_id = ${userId}`;
    return u;
  });
  if (!u) redirect(`${target}?account_error=missing#accounts`);
  if (status === "active") await forgetFailures(`login-fail:${userId}:`);
  await audit(user, `account.${status === "active" ? "reactivated" : status}`, "user", userId, { reason }, status === "active" ? "info" : "warning");
  revalidatePath(target);
  redirect(`${target}?account=${status}#accounts`);
}

/** Issue student accounts for a whole section at once; returns printable activation slips. */
export type SlipsState = { error?: string; slips?: { name: string; uid: string; address: string; link: string }[] } | undefined;

export async function issueSectionAccounts(_: SlipsState, form: FormData): Promise<SlipsState> {
  const user = await admin();
  const sectionId = Number(form.get("section_id"));
  const [sec] = await sql`select se.id from sections se join classes c on c.id = se.class_id where se.id = ${sectionId} and c.school_id = ${user.schoolId}`;
  if (!sec) return { error: "Choose a section." };
  const rows = await sql<{ id: number; full_name: string; user_id: number | null; uid: string }[]>`
    select s.id, s.full_name, s.user_id, l.uid from students s join learners l on l.id = s.learner_id left join users u on u.id = s.user_id
    where s.section_id = ${sectionId} and s.school_id = ${user.schoolId} and s.status = 'active' and (s.user_id is null or u.status = 'invited')
    order by s.roll_no nulls last, s.full_name limit 80`;
  if (!rows.length) return { error: "Every student in this section already has an active account." };
  const [{ dom }] = await sql<{ dom: string }[]>`select coalesce(nullif(email_domain, ''), slug || '.schoolpay.pk') as dom from schools where id = ${user.schoolId}`;
  const base = await appUrl();
  const slips: NonNullable<SlipsState>["slips"] = [];
  for (const r of rows) {
    const userId = r.user_id ?? (await sql.begin(async (tx) => {
      const [u] = await tx<{ id: number }[]>`
        insert into users (school_id, name, email, password_hash, role, status) values (${user.schoolId}, ${r.full_name}, ${`${r.uid}@students.${dom}`}, ${await unusablePassword()}, 'student', 'invited') returning id`;
      await tx`update students set user_id = ${u.id} where id = ${r.id}`;
      await ensureInstitutionalEmail(u.id, tx);
      return u.id;
    }));
    const token = await issueActivation(userId);
    slips.push({ name: r.full_name, uid: r.uid, address: `${r.uid}@students.${dom}`, link: `${base}/activate?token=${token}` });
  }
  await audit(user, "account.section_issued", "section", sectionId, { count: slips.length }, "warning");
  return { slips };
}

/** Identity settings: the school's institutional domain and admission number format. */
export async function saveIdentitySettings(form: FormData) {
  const user = await admin();
  const rawDomain = String(form.get("email_domain") ?? "").trim();
  const domain = rawDomain ? normalizeDomain(rawDomain) : null;
  if (rawDomain && !domain) redirect("/admin/settings/identity?error=domain");
  if (domain && /(^|\.)schoolpay\.pk$/.test(domain)) redirect("/admin/settings/identity?error=reserved");
  const format = String(form.get("admission_format") ?? "").trim() || "ADM-{SEQ}";
  if (!validAdmissionFormat(format)) redirect("/admin/settings/identity?error=format");
  if (domain) {
    const [{ taken }] = await sql<{ taken: boolean }[]>`select domain_in_use(${domain}) as taken`;
    if (taken) redirect("/admin/settings/identity?error=domain_taken");
  }
  // Changing the domain affects new addresses only; addresses already issued stay valid and reserved.
  // A changed domain has to be proved again, with a new record.
  await sql`update schools set domain_token = case when lower(coalesce(email_domain, '')) = ${domain ?? ""} then domain_token else replace(gen_random_uuid()::text, '-', '') end,
    email_domain = ${domain}, email_domain_verified_at = case when lower(coalesce(email_domain, '')) = ${domain ?? ""} then email_domain_verified_at end where id = ${user.schoolId}`;
  await saveSetting(user.schoolId, "identity", { admissionFormat: format });
  await audit(user, "settings.identity_saved", "school", user.schoolId, { domain, format }, "warning");
  revalidatePath("/admin/settings/identity");
  redirect("/admin/settings/identity?saved=1");
}

/** Which provider runs the school's own mailboxes, or none. Signing in never depends on this. */
export async function saveMailboxes(form: FormData) {
  const user = await admin();
  const raw = String(form.get("provider") ?? ""), provider = raw in MAILBOX_PROVIDERS ? raw : null;
  await sql`update schools set mailbox_provider = ${provider} where id = ${user.schoolId}`;
  await audit(user, "settings.mailboxes_saved", "school", user.schoolId, { provider }, "warning");
  revalidatePath("/admin/settings/identity");
  redirect("/admin/settings/identity?mailboxes=saved#mailboxes");
}
/** Looks for the school's record in the DNS of its domain. */
export async function checkDomain() {
  const user = await admin();
  if (!(await rateLimit(`domain-check:${user.schoolId}`, 20, 3600))) redirect("/admin/settings/identity?mailboxes=limit#mailboxes");
  const [s] = await sql<{ email_domain: string | null; domain_token: string }[]>`select email_domain, domain_token from schools where id = ${user.schoolId}`;
  if (!s.email_domain) redirect("/admin/settings/identity?mailboxes=no_domain#mailboxes");
  const found = await hasDomainRecord(s.email_domain, s.domain_token);
  if (found === "yes") await sql`update schools set email_domain_verified_at = now() where id = ${user.schoolId} and email_domain = ${s.email_domain} and domain_token = ${s.domain_token}`;
  await audit(user, "settings.domain_checked", "school", user.schoolId, { domain: s.email_domain, found }, "warning");
  revalidatePath("/admin/settings/identity");
  redirect(`/admin/settings/identity?mailboxes=${found}#mailboxes`);
}
