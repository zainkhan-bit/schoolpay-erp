"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, createToken, hashPassword, requireSchoolUser } from "@/lib/auth";
import { startAcademicYear } from "@/lib/promotion";
import { schoolClock } from "@/lib/school-filters";
import { sql } from "@/lib/db";
import { ensureInstitutionalEmail } from "@/lib/identity";
import { checkLimit, periodPrice, planChangeBlocker } from "@/lib/subscription";
import { emailInvite } from "@/lib/mailer";
import { getSetting, saveSetting } from "@/lib/settings";
import { closeStudentAccess } from "@/lib/student-access";
import { typeMatches } from "@/lib/file-type";

const fail = (path: string, e: z.ZodError) => redirect(`${path}${path.includes("?") ? "&" : "?"}error=${String(e.issues[0]?.path[0] ?? "form")}`);
const admin = () => requireSchoolUser(["school_admin"]);
const STAFF_ROLES = ["school_admin", "teacher", "accountant", "hr_officer", "librarian", "transport_manager", "coordinator"] as const;

// ── School setup wizard ────────────────────────────────────────────────
export async function saveSchoolProfile(form: FormData) {
  const user = await admin();
  const d = z.object({
    name: z.string().trim().min(3).max(120),
    timezone: z.enum(["Asia/Karachi", "Asia/Dubai", "Asia/Riyadh", "Europe/London"]),
    board: z.string().trim().min(2).max(60),
    locale: z.enum(["en", "ur"]),
    next: z.enum(["stay", "campus"]).default("campus"),
  }).safeParse(Object.fromEntries(form));
  if (!d.success) return fail("/admin/setup?step=school", d.error);
  await sql`update schools set name = ${d.data.name}, timezone = ${d.data.timezone}, board = ${d.data.board}, locale = ${d.data.locale} where id = ${user.schoolId}`;
  const logo = await readLogo(form);
  if (logo === "invalid") redirect("/admin/setup?step=school&error=logo");
  if (logo) await saveSetting(user.schoolId, "branding", { ...(await getBranding(user.schoolId)), logo });
  await audit(user, "setup.school_saved", "school", user.schoolId, { board: d.data.board });
  revalidatePath("/", "layout");
  redirect(d.data.next === "stay" ? "/admin/setup?step=school&saved=1" : "/admin/setup?step=campus");
}

export async function saveAcademicYear(form: FormData) {
  const user = await admin();
  const d = z.object({
    name: z.string().trim().regex(/^\d{4}[–-]\d{2}$/, "Use the format 2026–27."),
    starts_on: z.iso.date(),
    ends_on: z.iso.date(),
    terms: z.enum(["Two terms", "Three terms", "Four quarters"]),
    current: z.string().optional(),
    from: z.enum(["setup", "settings"]).default("setup"),
  }).safeParse(Object.fromEntries(form));
  const back = form.get("from") === "settings" ? "/admin/setup?step=year" : "/admin/setup?step=year";
  if (!d.success) return fail(back, d.error);
  if (d.data.ends_on <= d.data.starts_on) redirect(`${back}&error=ends_on`);
  const name = d.data.name.replace("-", "–");
  const firstTerm = d.data.terms === "Four quarters" ? "Quarter 1" : "Term 1";
  const { today } = await schoolClock(user.schoolId);
  const saved = await sql.begin(async (tx) => {
    const [existing] = await tx<{ id: number }[]>`select id from academic_years where school_id = ${user.schoolId} and name = ${name}`;
    if (existing) await tx`update academic_years set starts_on = ${d.data.starts_on}, ends_on = ${d.data.ends_on}, terms = ${d.data.terms} where id = ${existing.id}`;
    const [added] = existing ? [existing] : await tx<{ id: number }[]>`insert into academic_years (school_id, name, starts_on, ends_on, current_term, is_current, terms) values (${user.schoolId}, ${name}, ${d.data.starts_on}, ${d.data.ends_on}, ${firstTerm}, false, ${d.data.terms}) returning id`;
    // students move into their places for the new year, and the finished year is closed
    return d.data.current ? startAcademicYear(tx, user.schoolId, added.id, today) : { ok: true as const };
  });
  if (!saved.ok) redirect(`${back}&error=closed`);
  await audit(user, "setup.academic_year_saved", "academic_year", name, { terms: d.data.terms });
  revalidatePath("/", "layout");
  redirect("/admin/setup?step=invite&year=saved");
}

export async function completeSetup() {
  const user = await admin();
  await sql`update schools set setup_completed_at = coalesce(setup_completed_at, now()) where id = ${user.schoolId}`;
  await audit(user, "setup.completed", "school", user.schoolId);
  redirect("/admin?setup=done");
}

// ── Campuses and branches ───────────────────────────────────────────────
export async function saveCampus(form: FormData) {
  const user = await admin();
  const from = form.get("from") === "setup" ? "setup" : "campuses";
  const id = Number(form.get("id")) || 0;
  const back = from === "setup" ? "/admin/setup?step=campus" : `/admin/campuses${id ? `?edit=${id}` : "?new=1"}`;
  const d = z.object({
    name: z.string().trim().min(3).max(80),
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,12}$/, "Use 2–12 letters, numbers or dashes."),
    address: z.string().trim().min(5).max(200),
    phone: z.string().trim().regex(/^\+?[0-9 \-]{7,18}$/).or(z.literal("")),
    head_user_id: z.coerce.number().int().nonnegative().default(0),
  }).safeParse(Object.fromEntries(form));
  if (!d.success) return fail(back, d.error);
  const [plan] = await sql<{ max_campuses: number; used: number }[]>`
    select p.max_campuses, (select count(*) from campuses where school_id = ${user.schoolId} and status = 'active')::int as used
    from schools s join subscription_plans p on p.id = s.plan_id where s.id = ${user.schoolId}`;
  if (!id && plan && plan.used >= plan.max_campuses) redirect(`${back}&error=limit`);
  const [dup] = await sql`select 1 from campuses where school_id = ${user.schoolId} and upper(code) = ${d.data.code} and id <> ${id}`;
  if (dup) redirect(`${back}&error=code_taken`);
  const head = d.data.head_user_id
    ? (await sql<{ id: number }[]>`select id from users where id = ${d.data.head_user_id} and school_id = ${user.schoolId} and role in ('school_admin','coordinator')`)[0]?.id ?? null
    : null;
  let campusId = id;
  if (id) {
    const r = await sql`update campuses set name = ${d.data.name}, code = ${d.data.code}, address = ${d.data.address}, phone = ${d.data.phone}, head_user_id = ${head} where id = ${id} and school_id = ${user.schoolId}`;
    if (!r.count) redirect("/admin/campuses?error=missing");
  } else {
    const [{ main }] = await sql<{ main: boolean }[]>`select not exists (select 1 from campuses where school_id = ${user.schoolId}) as main`;
    [{ id: campusId }] = await sql<{ id: number }[]>`insert into campuses (school_id, name, code, address, phone, head_user_id, is_main) values (${user.schoolId}, ${d.data.name}, ${d.data.code}, ${d.data.address}, ${d.data.phone}, ${head}, ${main}) returning id`;
  }
  await audit(user, id ? "campus.updated" : "campus.created", "campus", campusId, { code: d.data.code });
  revalidatePath("/", "layout");
  if (from === "setup") redirect(form.get("another") ? "/admin/setup?step=campus&added=1" : "/admin/setup?step=year");
  redirect(`/admin/campuses?saved=${campusId}`);
}

export async function setCampusStatus(id: number, status: "active" | "disabled") {
  const user = await admin();
  const [c] = await sql<{ is_main: boolean; students: number }[]>`
    select is_main, (select count(*) from students where campus_id = ${id} and status = 'active')::int as students from campuses where id = ${id} and school_id = ${user.schoolId}`;
  if (!c) redirect("/admin/campuses?error=missing");
  if (status === "disabled" && c.is_main) redirect("/admin/campuses?error=main");
  if (status === "disabled" && c.students > 0) redirect(`/admin/campuses?error=has_students&n=${c.students}`);
  await sql`update campuses set status = ${status} where id = ${id}`;
  await audit(user, `campus.${status === "active" ? "enabled" : "disabled"}`, "campus", id, {}, "warning");
  revalidatePath("/", "layout");
  redirect(`/admin/campuses?status=${status}`);
}

// ── Users and invitations ──────────────────────────────────────────────
const userSchema = z.object({
  name: z.string().trim().min(3).max(80),
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(STAFF_ROLES),
  campus_id: z.coerce.number().int().nonnegative().default(0),
  access_expires_on: z.union([z.literal(""), z.iso.date()]).default(""),
});

/** A login for a new person counts towards the plan's staff limit, like an employee record does. */
const staffLimitReached = async (schoolId: number) => !(await checkLimit(schoolId, "staff")).ok;

async function upsertStaffUser(schoolId: number, data: z.infer<typeof userSchema>, status: "invited" | "active", password?: string) {
  const [{ taken }] = await sql<{ taken: boolean }[]>`select email_in_use(${data.email}) as taken`;
  if (taken) return null;
  const campus = data.campus_id ? (await sql<{ id: number }[]>`select id from campuses where id = ${data.campus_id} and school_id = ${schoolId} and status = 'active'`)[0]?.id ?? null : null;
  const hash = await hashPassword(password ?? crypto.randomUUID());
  const [u] = await sql<{ id: number }[]>`
    insert into users (school_id, name, email, password_hash, role, status, campus_id, access_expires_on)
    values (${schoolId}, ${data.name}, ${data.email}, ${hash}, ${data.role}::user_role, ${status}, ${campus}, ${data.access_expires_on || null})
    returning id`;
  await ensureInstitutionalEmail(u.id);
  return u.id;
}

export async function inviteUser(form: FormData) {
  const user = await admin();
  const d = userSchema.safeParse(Object.fromEntries(form));
  if (!d.success) return fail("/admin/users/invite", d.error);
  if (d.data.access_expires_on && d.data.access_expires_on <= new Date().toISOString().slice(0, 10)) redirect("/admin/users/invite?error=access_expires_on");
  if (await staffLimitReached(user.schoolId)) redirect("/admin/users/invite?error=limit");
  const id = await upsertStaffUser(user.schoolId, d.data, "invited");
  if (!id) redirect("/admin/users/invite?error=email_taken");
  const token = await createToken(id, "reset", 7 * 24 * 60);
  await emailInvite(id, token);
  await sql`insert into notifications (user_id, title, body, link) values (${user.id}, 'Invitation created', ${`Invitation for ${d.data.name} is valid for 7 days.`}, '/admin/users')`;
  await audit(user, "user.invited", "user", id, { role: d.data.role }, "warning");
  redirect(`/admin/users?invited=${id}&link=${encodeURIComponent(`/reset-password?token=${token}`)}`);
}

export async function createUser(form: FormData) {
  const user = await admin();
  const d = userSchema.extend({ status: z.enum(["pending", "active"]), password: z.string().optional().default("") }).safeParse(Object.fromEntries(form));
  if (!d.success) return fail("/admin/users/new", d.error);
  const min = (await getSetting(user.schoolId, "security")).passwordMinLength;
  if (d.data.status === "active" && (d.data.password.length < min || !/[A-Za-z]/.test(d.data.password) || !/\d/.test(d.data.password))) redirect(`/admin/users/new?error=password&min=${min}`);
  if (await staffLimitReached(user.schoolId)) redirect("/admin/users/new?error=limit");
  const id = await upsertStaffUser(user.schoolId, d.data, d.data.status === "active" ? "active" : "invited", d.data.status === "active" ? d.data.password : undefined);
  if (!id) redirect("/admin/users/new?error=email_taken");
  let link = "";
  if (d.data.status === "pending") {
    const token = await createToken(id, "reset", 7 * 24 * 60);
    await emailInvite(id, token);
    link = `/reset-password?token=${token}`;
  }
  await audit(user, "user.created", "user", id, { role: d.data.role, status: d.data.status }, "warning");
  redirect(`/admin/users?created=${id}${link ? `&link=${encodeURIComponent(link)}` : ""}`);
}

export async function resendInvite(id: number) {
  const user = await admin();
  const [u] = await sql<{ id: number }[]>`select id from users where id = ${id} and school_id = ${user.schoolId} and status = 'invited'`;
  if (!u) redirect("/admin/users?error=missing");
  const token = await createToken(id, "reset", 7 * 24 * 60);
  await emailInvite(id, token);
  await audit(user, "user.invite_resent", "user", id);
  redirect(`/admin/users?invited=${id}&link=${encodeURIComponent(`/reset-password?token=${token}`)}`);
}

export async function setUserStatus(id: number, status: "active" | "disabled") {
  const user = await admin();
  if (id === user.id) redirect("/admin/users?error=self");
  const r = await sql`update users set status = ${status}, failed_logins = 0 where id = ${id} and school_id = ${user.schoolId} and role not in ('parent','student') and status <> 'invited'`;
  if (!r.count) redirect("/admin/users?error=missing");
  if (status === "disabled") await sql`delete from sessions where user_id = ${id}`;
  await audit(user, `user.${status === "active" ? "enabled" : "disabled"}`, "user", id, {}, "warning");
  redirect(`/admin/users?status=${status}`);
}

// ── Coordinator permissions ────────────────────────────────────────────
export async function saveCoordinator(form: FormData) {
  const user = await admin();
  const d = z.object({ user_id: z.coerce.number().int().positive(), campus_id: z.coerce.number().int().nonnegative().default(0) }).safeParse(Object.fromEntries(form));
  if (!d.success) return fail("/admin/coordinators", d.error);
  const [u] = await sql<{ id: number }[]>`select id from users where id = ${d.data.user_id} and school_id = ${user.schoolId} and role = 'coordinator'`;
  if (!u) redirect("/admin/coordinators?error=user_id");
  const campus = d.data.campus_id ? (await sql<{ id: number }[]>`select id from campuses where id = ${d.data.campus_id} and school_id = ${user.schoolId}`)[0]?.id ?? null : null;
  const g = (k: string) => form.get(k) === "on";
  await sql`
    insert into coordinator_grants (user_id, school_id, campus_id, students, staff, finance, credentials, updated_by)
    values (${u.id}, ${user.schoolId}, ${campus}, ${g("students")}, ${g("staff")}, false, false, ${user.id})
    on conflict (user_id) do update set campus_id = excluded.campus_id, students = excluded.students, staff = excluded.staff,
      updated_by = excluded.updated_by, updated_at = now()`;
  await audit(user, "coordinator.permissions_saved", "user", u.id, { campus, students: g("students"), staff: g("staff") }, "warning");
  redirect(`/admin/coordinators?user=${u.id}&saved=1`);
}

// ── Branding ───────────────────────────────────────────────────────────
export type Branding = { displayName?: string; logo?: string; letterhead?: string; primaryColor?: string };
async function getBranding(schoolId: number): Promise<Branding> {
  const [row] = await sql<{ value: Branding }[]>`select value from school_settings where school_id = ${schoolId} and key = 'branding'`;
  return row?.value ?? {};
}

async function readImage(file: FormDataEntryValue | null, maxKb: number): Promise<string | "invalid" | null> {
  if (!(file instanceof File) || file.size === 0) return null;
  if (!["image/png", "image/jpeg", "image/svg+xml", "image/webp"].includes(file.type) || file.size > maxKb * 1024) return "invalid";
  const buf = Buffer.from(await file.arrayBuffer());
  if (!typeMatches(buf, file.type)) return "invalid";
  return `data:${file.type};base64,${buf.toString("base64")}`;
}
const readLogo = (form: FormData) => readImage(form.get("logo"), 300);

export async function saveBranding(form: FormData) {
  const user = await admin();
  const d = z.object({
    display_name: z.string().trim().min(3).max(120),
    primary_color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  }).safeParse(Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string")));
  if (!d.success) return fail("/admin/settings/branding", d.error);
  const [logo, letterhead] = await Promise.all([readLogo(form), readImage(form.get("letterhead"), 800)]);
  if (logo === "invalid") redirect("/admin/settings/branding?error=logo");
  if (letterhead === "invalid") redirect("/admin/settings/branding?error=letterhead");
  const current = await getBranding(user.schoolId);
  const next: Branding = { ...current, displayName: d.data.display_name, primaryColor: d.data.primary_color.toLowerCase() };
  if (logo) next.logo = logo;
  if (letterhead) next.letterhead = letterhead;
  if (form.get("remove_logo") === "on") delete next.logo;
  await saveSetting(user.schoolId, "branding", next);
  await sql`update schools set primary_color = ${next.primaryColor!} where id = ${user.schoolId}`;
  await audit(user, "settings.branding_saved", "school_settings", "branding", { color: next.primaryColor, logo: Boolean(next.logo), letterhead: Boolean(next.letterhead) });
  revalidatePath("/", "layout");
  redirect("/admin/settings/branding?saved=1");
}

// ── Backup and restore ─────────────────────────────────────────────────
export async function requestRestore(form: FormData) {
  const user = await admin();
  const d = z.object({ backup_id: z.coerce.number().int().positive(), reason: z.string().trim().min(15).max(500), confirm: z.literal("on") }).safeParse(Object.fromEntries(form));
  if (!d.success) return fail("/admin/settings/backup", d.error);
  const result = await sql.begin(async (tx) => {
    const [backup] = await tx<{ captured_at: string }[]>`select captured_at::text from tenant_backups where id = ${d.data.backup_id}
      and school_id = ${user.schoolId} and status = 'verified' for share`;
    if (!backup) return { error: "backup_id" } as const;
    const [r] = await tx<{ id: number }[]>`insert into restore_requests (school_id, backup_at, backup_id, reason, requested_by)
      values (${user.schoolId}, ${backup.captured_at}, ${d.data.backup_id}, ${d.data.reason}, ${user.id})
      on conflict (school_id) where status = 'pending' and backup_id is not null do nothing returning id`;
    if (!r) return { error: "pending" } as const;
    await tx`insert into support_tickets (school_id, user_id, subject, body, priority, status, category)
      values (${user.schoolId}, ${user.id}, ${`Restore request #${r.id}`}, ${`Verified backup #${d.data.backup_id}. Reason: ${d.data.reason}`}, 'high', 'open', 'data')`;
    return { id: r.id } as const;
  });
  if ("error" in result) redirect(`/admin/settings/backup?error=${result.error}`);
  await audit(user, "tenant.restore_requested", "restore_request", result.id, { backup: d.data.backup_id }, "critical");
  redirect("/admin/settings/backup?requested=1");
}

// ── Subscription checkout ──────────────────────────────────────────────
export async function checkoutSubscription(form: FormData) {
  // Billing must keep working while the subscription is lapsed, so the school can renew.
  const user = await requireSchoolUser(["school_admin"], { allowLapsed: true });
  const d = z.object({
    plan_id: z.coerce.number().int().positive(),
    cycle: z.enum(["monthly", "yearly"]),
    contact: z.string().trim().min(5).max(120),
    method: z.enum(["bank_transfer", "card", "jazzcash"]),
    terms: z.literal("on"),
  }).safeParse(Object.fromEntries(form));
  if (!d.success) return fail("/admin/billing", d.error);
  const [plan] = await sql<{ id: number; name: string; price_monthly: number; price_yearly: number | null }[]>`
    select id, name, price_monthly::float, price_yearly::float from subscription_plans where id = ${d.data.plan_id} and is_active`;
  if (!plan) redirect("/admin/billing?error=plan_id");
  const blocker = await planChangeBlocker(user.schoolId, plan.id);
  if (blocker) redirect(`/admin/billing?error=${blocker === "students" ? "too_small" : `too_small_${blocker}`}&plan=${plan.id}`);
  const amount = periodPrice(plan, d.data.cycle);
  const months = d.data.cycle === "yearly" ? 12 : 1;
  // The plan changes and the period extends only when this invoice is paid (never on a click).
  const invoiceNo = await sql.begin(async (tx) => {
    const [sub] = await tx<{ renews_on: string }[]>`select renews_on::text from subscriptions where school_id = ${user.schoolId} for update`; // two tabs can't ask for two invoices
    if (!sub) return null;
    const [pending] = await tx`select id from platform_invoices where school_id = ${user.schoolId} and status in ('open', 'overdue') and kind = 'upgrade' and applied_at is null`;
    if (pending) return null;
    // Paying for the plan the school already has: that is the renewal, if one is waiting.
    const [same] = await tx<{ invoice_no: string }[]>`select invoice_no from platform_invoices where school_id = ${user.schoolId} and status in ('open', 'overdue') and kind = 'renewal' and plan_id = ${plan.id} and billing_cycle = ${d.data.cycle} limit 1`;
    if (same) return same.invoice_no;
    // The service period is written when the payment is recorded: the plan starts with the payment, not with the request.
    const [made] = await tx<{ invoice_no: string }[]>`insert into platform_invoices (school_id, invoice_no, period, amount, status, issued_on, due_on, plan_id, plan_name, billing_cycle, months, kind, requested_plan_id, requested_billing_cycle)
      values (${user.schoolId}, next_platform_invoice_no(), ${`${plan.name} · ${months} month${months === 1 ? "" : "s"} from payment`}, ${amount}, 'open', current_date, current_date + 10, ${plan.id}, ${plan.name}, ${d.data.cycle}, ${months}, 'upgrade', ${plan.id}, ${d.data.cycle}) returning invoice_no`;
    await tx`update subscriptions set pending_plan_id = ${plan.id} where school_id = ${user.schoolId}`;
    return made.invoice_no;
  });
  if (!invoiceNo) redirect("/admin/billing?error=pending");
  await saveSetting(user.schoolId, "billing", { contact: d.data.contact, method: d.data.method });
  await audit(user, "subscription.checkout", "platform_invoice", invoiceNo, { plan: plan.name, cycle: d.data.cycle, amount }, "warning");
  revalidatePath("/", "layout");
  redirect(`/admin/billing?done=${invoiceNo}`);
}

// ── Student transfer / withdrawal ─────────────────────────────────────
export async function transferStudent(studentId: number, form: FormData) {
  const user = await admin();
  const back = `/admin/students/${studentId}/transfer`;
  const d = z.object({
    kind: z.enum(["transfer", "withdrawal"]),
    to_campus_id: z.coerce.number().int().nonnegative().default(0),
    effective_on: z.iso.date(),
    reason: z.string().trim().min(10).max(500),
    dues_ack: z.string().optional(),
  }).safeParse(Object.fromEntries(form));
  if (!d.success) return fail(back, d.error);
  const [s] = await sql<{ id: number; campus_id: number | null; full_name: string; status: string; dues: number }[]>`
    select s.id, s.campus_id, s.full_name, s.status,
      coalesce((select sum(amount - discount + fine - paid) from invoices where student_id = s.id and status in ('unpaid','partial','overdue')), 0)::float as dues
    from students s where s.id = ${studentId} and s.school_id = ${user.schoolId}`;
  if (!s || s.status !== "active") redirect(`${back}?error=inactive`);
  if (s.dues > 0 && !d.data.dues_ack) redirect(`${back}?error=dues`);
  let to: number | null = null;
  if (d.data.kind === "transfer") {
    const [c] = await sql<{ id: number }[]>`select id from campuses where id = ${d.data.to_campus_id} and school_id = ${user.schoolId} and status = 'active'`;
    if (!c || c.id === s.campus_id) redirect(`${back}?error=to_campus_id`);
    to = c.id;
  }
  await sql.begin(async (tx) => {
    await tx`insert into student_transfers (school_id, student_id, kind, from_campus_id, to_campus_id, effective_on, reason, dues, created_by)
      values (${user.schoolId}, ${s.id}, ${d.data.kind}, ${s.campus_id}, ${to}, ${d.data.effective_on}, ${d.data.reason}, ${s.dues}, ${user.id})`;
    if (d.data.kind === "transfer") await tx`update students set campus_id = ${to} where id = ${s.id}`;
    else {
      await tx`update students set status = 'transferred' where id = ${s.id}`;
      await closeStudentAccess(tx, user.schoolId, s.id);
    }
  });
  await audit(user, `student.${d.data.kind}`, "student", s.id, { to, dues: s.dues }, "warning");
  revalidatePath("/admin/students");
  redirect(`/admin/students/${s.id}?${d.data.kind}=1`);
}

// ── Announcements ──────────────────────────────────────────────────────
export async function saveAnnouncement(form: FormData) {
  const user = await admin();
  const d = z.object({
    id: z.coerce.number().int().nonnegative().default(0),
    title: z.string().trim().min(5).max(120),
    audience: z.enum(["all", "parents", "students", "staff", "teachers"]),
    body: z.string().trim().min(10).max(4000),
    publish_on: z.union([z.literal(""), z.iso.date()]).default(""),
    pinned: z.string().optional(),
    intent: z.enum(["publish", "draft"]),
  }).safeParse(Object.fromEntries(form));
  if (!d.success) return fail(`/admin/announcements${form.get("id") ? `?edit=${form.get("id")}` : ""}`, d.error);
  const today = new Date().toISOString().slice(0, 10);
  const status = d.data.intent === "draft" ? "draft" : d.data.publish_on && d.data.publish_on > today ? "scheduled" : "published";
  const when = status === "draft" ? null : d.data.publish_on && d.data.publish_on > today ? `${d.data.publish_on}T08:00:00+05:00` : new Date().toISOString();
  let id = d.data.id;
  if (id) {
    const r = await sql`update notices set title = ${d.data.title}, audience = ${d.data.audience}, body = ${d.data.body}, pinned = ${!!d.data.pinned}, status = ${status}, published_at = coalesce(${when}::timestamptz, published_at) where id = ${id} and school_id = ${user.schoolId}`;
    if (!r.count) redirect("/admin/announcements?error=missing");
  } else {
    [{ id }] = await sql<{ id: number }[]>`insert into notices (school_id, title, body, audience, author_id, pinned, published_at, status)
      values (${user.schoolId}, ${d.data.title}, ${d.data.body}, ${d.data.audience}, ${user.id}, ${!!d.data.pinned}, ${when ?? new Date().toISOString()}, ${status}) returning id`;
  }
  let delivered = 0;
  if (status === "published") {
    const roles = { all: ["teacher", "accountant", "hr_officer", "librarian", "transport_manager", "coordinator", "parent", "student"], parents: ["parent"], students: ["student"], staff: ["teacher", "accountant", "hr_officer", "librarian", "transport_manager", "coordinator"], teachers: ["teacher"] }[d.data.audience];
    const rows = await sql`insert into notifications (user_id, title, body, link)
      select id, ${`Notice: ${d.data.title}`}, ${d.data.body.slice(0, 140)}, '/notifications' from users
      where school_id = ${user.schoolId} and status = 'active' and role::text in ${sql(roles)} returning id`;
    delivered = rows.length;
  }
  await audit(user, `notice.${status}`, "notice", id, { audience: d.data.audience, delivered });
  revalidatePath("/", "layout");
  redirect(`/admin/announcements?${status}=${id}&delivered=${delivered}`);
}

export async function deleteAnnouncement(id: number) {
  const user = await admin();
  const r = await sql`delete from notices where id = ${id} and school_id = ${user.schoolId}`;
  if (r.count) await audit(user, "notice.deleted", "notice", id, {}, "warning");
  redirect("/admin/announcements?deleted=1");
}
