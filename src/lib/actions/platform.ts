"use server";

import type { TransactionSql } from "postgres";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, createToken, hashPassword, requireUser } from "../auth";
import { requestTenantBackup } from "../tenant-backups";
import { sql } from "../db";
import { emailInvite } from "../mailer";
import { defaultRolePermissionRows } from "../role-defaults";
import { applyPlatformPayment, voidOpenRenewals, voidPlatformInvoice, planChangeBlocker, runSubscriptionLifecycle } from "../subscription";
import { periodPrice } from "../subscription-core";

const superAdmin = () => requireUser(["super_admin"]);

const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "school";

const tenantSchema = z.object({
  school_name: z.string().trim().min(3).max(120),
  city: z.string().trim().min(2).max(60),
  admin_name: z.string().trim().min(3).max(80),
  admin_email: z.string().trim().toLowerCase().email(),
  phone: z.string().trim().max(30).optional().default(""),
  plan_id: z.coerce.number().int().positive(),
});
type Tenant = z.infer<typeof tenantSchema>;

/**
 * Provision a tenant: school, main campus, current academic year, a 14-day trial subscription, default staff role permissions and the principal's account.
 * The principal sets their own password from a one-time link (valid 7 days); no password is ever shown or emailed in clear.
 */
async function provisionTenant(tx: TransactionSql, t: Tenant) {
  await tx`select pg_advisory_xact_lock(hashtext(${t.admin_email}), 2048)`;
  const [taken] = await tx`select 1 from users where email = ${t.admin_email}`;
  if (taken) return { error: "admin_email" as const };
  const [plan] = await tx<{ id: number; price_monthly: number; trial_days: number }[]>`select id, price_monthly::float, trial_days from subscription_plans where id = ${t.plan_id} and is_active`;
  if (!plan) return { error: "plan_id" as const };
  let slug = slugify(t.school_name);
  await tx`select pg_advisory_xact_lock(hashtext(${slug}), 2049)`;
  const [dupe] = await tx`select 1 from schools where slug = ${slug}`;
  if (dupe) slug = `${slug}-${randomBytes(2).toString("hex")}`;
  const year = new Date().getMonth() >= 7 ? new Date().getFullYear() : new Date().getFullYear() - 1;
  const [s] = await tx<{ id: number }[]>`insert into schools (name, slug, city, phone, email, status, plan_id) values (${t.school_name}, ${slug}, ${t.city}, ${t.phone}, ${t.admin_email}, 'trial', ${plan.id}) returning id`;
  await tx`insert into campuses (school_id, name, address, is_main) values (${s.id}, 'Main campus', ${t.city}, true)`;
  await tx`insert into academic_years (school_id, name, starts_on, ends_on, current_term, is_current) values (${s.id}, ${`${year}–${String(year + 1).slice(2)}`}, ${`${year}-08-01`}, ${`${year + 1}-07-31`}, 'Term 1', true)`;
  await tx`insert into subscriptions (school_id, plan_id, status, started_on, renews_on, amount, billing_cycle) values (${s.id}, ${plan.id}, 'trial', current_date, current_date + ${plan.trial_days}::int, ${plan.price_monthly}, 'monthly')`;
  const perms = defaultRolePermissionRows(s.id);
  await tx`insert into role_permissions (school_id, role, permission, allowed)
    select ${s.id}, r::user_role, p, a from unnest(${perms.map((r) => r.role)}::text[], ${perms.map((r) => r.permission)}::text[], ${perms.map((r) => r.allowed)}::boolean[]) as t(r, p, a)
    on conflict do nothing`;
  const [u] = await tx<{ id: number }[]>`insert into users (school_id, name, email, phone, password_hash, role, status) values (${s.id}, ${t.admin_name}, ${t.admin_email}, ${t.phone}, ${await hashPassword(randomBytes(24).toString("hex"))}, 'school_admin', 'active') returning id`;
  await tx`select assign_institutional_email(${u.id})`;
  const token = await createToken(u.id, "reset", 7 * 24 * 60, tx);
  return { schoolId: s.id, userId: u.id, token };
}

export async function createSchool(form: FormData) {
  const user = await superAdmin();
  const d = tenantSchema.safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/platform/schools/new?error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  const r = await sql.begin((tx) => provisionTenant(tx, d.data));
  if ("error" in r) redirect(`/platform/schools/new?error=${r.error}`);
  await emailInvite(r.userId, r.token);
  await audit({ id: user.id, schoolId: r.schoolId }, "tenant.provisioned", "school", r.schoolId, { name: d.data.school_name, plan: d.data.plan_id }, "warning");
  revalidatePath("/platform");
  redirect(`/platform/schools/${r.schoolId}?created=1&invite=${r.token}`);
}

// ── Signup requests ─────────────────────────────────────────────────────
export async function saveSignupChecks(id: number, form: FormData) {
  const user = await superAdmin();
  const docs = form.get("documents_ok") === "on", domain = form.get("domain_ok") === "on", pay = form.get("payment_ok") === "on";
  const [r] = await sql<{ status: string }[]>`select status from signup_requests where id = ${id}`;
  if (!r || ["approved", "rejected"].includes(r.status)) redirect("/platform/signup-requests");
  const status = docs && domain && pay ? "ready" : r.status === "needs_info" ? "needs_info" : "new";
  await sql`update signup_requests set documents_ok = ${docs}, domain_ok = ${domain}, payment_ok = ${pay}, status = ${status} where id = ${id} and status = ${r.status}`;
  await audit(user, "signup.checks_saved", "signup_request", id, { docs, domain, pay });
  redirect(`/platform/signup-requests?open=${id}&saved=1`);
}

export async function decideSignup(id: number, decision: "approve" | "reject" | "needs_info", form: FormData) {
  const user = await superAdmin();
  const note = String(form.get("note") ?? "").trim().slice(0, 500);
  const back = `/platform/signup-requests?open=${id}`;
  const result = await sql.begin(async (tx) => {
    const [r] = await tx<{ school_name: string; contact_name: string; email: string; phone: string; city: string; plan_id: number | null; status: string; notes: string; documents_ok: boolean; domain_ok: boolean; payment_ok: boolean }[]>`
      select * from signup_requests where id = ${id} for update`;
    if (!r || ["approved", "rejected"].includes(r.status)) return { error: "closed" };
    if (decision !== "approve") {
      if (note.length < 5) return { error: "note" };
      const status = decision === "reject" ? "rejected" : "needs_info";
      if (r.status === status && r.notes === note) return { error: "duplicate" };
      await tx`update signup_requests set status = ${status}, notes = ${note}, decided_by = ${user.id}, decided_at = now() where id = ${id}`;
      const queued = Boolean(r.email.trim());
      if (queued) await tx`insert into notification_deliveries (channel, recipient, category, title, body, link)
        values ('email', ${r.email.trim()}, 'signup', ${decision === "reject" ? "School Pay signup decision" : "More information needed for School Pay signup"},
          ${`Dear ${r.contact_name}, ${note}`}, '/contact')`;
      return { queued };
    }
    if (!(r.documents_ok && r.domain_ok && r.payment_ok)) return { error: "checks" };
    const [starter] = await tx<{ id: number }[]>`select id from subscription_plans where is_active order by price_monthly limit 1`;
    const planId = r.plan_id ?? starter?.id;
    if (!planId) return { error: "plan_id" };
    const provisioned = await provisionTenant(tx, { school_name: r.school_name, city: r.city || "—", admin_name: r.contact_name, admin_email: r.email.toLowerCase(), phone: r.phone ?? "", plan_id: planId });
    if ("error" in provisioned) return provisioned;
    await tx`update signup_requests set status = 'approved', notes = ${note}, decided_by = ${user.id}, decided_at = now(),
      provisioned_school_id = ${provisioned.schoolId} where id = ${id}`;
    return provisioned;
  });
  if ("error" in result && result.error) redirect(`${back}&error=${result.error}`);
  if ("schoolId" in result) {
    const delivery = await emailInvite(result.userId, result.token);
    await audit(user, "signup.approved", "signup_request", id, { schoolId: result.schoolId });
    redirect(`/platform/schools/${result.schoolId}?created=1&invite=${result.token}&delivery=${delivery}`);
  }
  await audit(user, `signup.${decision}`, "signup_request", id, { note }, decision === "reject" ? "warning" : "info");
  redirect(`${back}&decided=${decision}&email=${"queued" in result && result.queued ? "queued" : "unavailable"}`);
}

// ── Tenant controls ─────────────────────────────────────────────────────
export async function setSchoolStatus(schoolId: number, status: "active" | "suspended", form: FormData) {
  const user = await superAdmin();
  const [s] = await sql<{ name: string; status: string }[]>`select name, status from schools where id = ${schoolId}`;
  if (!s) redirect("/platform/schools");
  const back = `/platform/schools/${schoolId}`;
  const reason = String(form.get("reason") ?? "").trim();
  if (status === "suspended") {
    if (String(form.get("confirm") ?? "").trim() !== s.name) redirect(`${back}?error=confirm#license`);
    if (reason.length < 5) redirect(`${back}?error=reason#license`);
  }
  await sql.begin(async (tx) => {
    await tx`update schools set status = ${status} where id = ${schoolId}`;
    if (status === "suspended") {
      await tx`update subscriptions set status = 'past_due' where school_id = ${schoolId} and status in ('active','trial')`;
      await tx`delete from sessions where user_id in (select id from users where school_id = ${schoolId})`;
    } else {
      await tx`update subscriptions set status = 'active', renews_on = greatest(renews_on, current_date + 30) where school_id = ${schoolId} and status in ('past_due','expired','trial')`;
    }
  });
  await audit({ id: user.id, schoolId }, status === "suspended" ? "tenant.suspended" : "tenant.activated", "school", schoolId, { reason }, status === "suspended" ? "critical" : "warning");
  redirect(`${back}?status=${status}`);
}

export async function extendLicense(schoolId: number, form: FormData) {
  const user = await superAdmin();
  const days = Number(form.get("days"));
  if (![7, 14, 30, 90, 365].includes(days)) redirect(`/platform/schools/${schoolId}?error=days#license`);
  await sql`update subscriptions set renews_on = greatest(renews_on, current_date) + ${days}::int where school_id = ${schoolId}`;
  await voidOpenRenewals(schoolId, "The licence was extended");
  await audit({ id: user.id, schoolId }, "license.extended", "school", schoolId, { days }, "warning");
  redirect(`/platform/schools/${schoolId}?extended=${days}#license`);
}

export async function requestBackup(schoolId: number) {
  const user = await superAdmin();
  const request = await requestTenantBackup(schoolId, user.id);
  if (request) await audit({ id: user.id, schoolId }, "tenant.backup_requested", "tenant_backup", request.id);
  redirect(`/platform/schools/${schoolId}?backup=${request ? "new" : "existing"}`);
}

export async function setSyncStatus(schoolId: number, status: "healthy" | "degraded" | "failing") {
  const user = await superAdmin();
  await sql`update schools set sync_status = ${status} where id = ${schoolId}`;
  await audit({ id: user.id, schoolId }, "sync.status_set", "school", schoolId, { status }, status === "healthy" ? "info" : "warning");
  redirect(`/platform/schools/${schoolId}?sync=${status}`);
}

// ── Plans ───────────────────────────────────────────────────────────────
const opt = (v: number | "") => (v === "" ? null : v);
export async function savePlan(id: number | null, form: FormData) {
  const user = await superAdmin();
  const d = z.object({
    name: z.string().trim().min(2).max(40),
    price_monthly: z.coerce.number().min(0).max(10_000_000),
    max_students: z.coerce.number().int().min(10).max(1_000_000),
    max_campuses: z.coerce.number().int().min(1).max(500),
    price_yearly: z.union([z.literal(""), z.coerce.number().min(0).max(100_000_000)]).default(""),
    max_staff: z.union([z.literal(""), z.coerce.number().int().min(1).max(100_000)]).default(""),
    max_storage_mb: z.union([z.literal(""), z.coerce.number().int().min(100).max(10_000_000)]).default(""),
    trial_days: z.coerce.number().int().min(0).max(90).default(14),
    grace_days: z.coerce.number().int().min(0).max(60).default(7),
    features: z.string().max(2000),
  }).safeParse(Object.fromEntries(form));
  const back = `/platform/plans${id ? `?edit=${id}` : "?new=1"}`;
  if (!d.success) redirect(`${back}&error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  const features = d.data.features.split("\n").map((f) => f.trim()).filter(Boolean).slice(0, 20);
  const active = form.get("is_active") === "on";
  const [dup] = await sql`select 1 from subscription_plans where lower(name) = lower(${d.data.name}) and id <> ${id ?? 0}`;
  if (dup) redirect(`${back}&error=name`);
  if (id) {
    if (!active) {
      const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from subscriptions where plan_id = ${id} and status in ('active','trial')`;
      if (n) redirect(`${back}&error=in_use`);
    }
    await sql`update subscription_plans set name = ${d.data.name}, price_monthly = ${d.data.price_monthly}, max_students = ${d.data.max_students}, max_campuses = ${d.data.max_campuses}, features = ${features}, is_active = ${active},
      price_yearly = ${opt(d.data.price_yearly)}, max_staff = ${opt(d.data.max_staff)}, max_storage_mb = ${opt(d.data.max_storage_mb)}, trial_days = ${d.data.trial_days}, grace_days = ${d.data.grace_days} where id = ${id}`;
  } else {
    [{ id }] = await sql<{ id: number }[]>`insert into subscription_plans (name, price_monthly, max_students, max_campuses, features, is_active, price_yearly, max_staff, max_storage_mb, trial_days, grace_days)
      values (${d.data.name}, ${d.data.price_monthly}, ${d.data.max_students}, ${d.data.max_campuses}, ${features}, ${active}, ${opt(d.data.price_yearly)}, ${opt(d.data.max_staff)}, ${opt(d.data.max_storage_mb)}, ${d.data.trial_days}, ${d.data.grace_days}) returning id`;
  }
  await audit({ id: user.id, schoolId: null }, "plan.saved", "plan", id!, { ...d.data, features, active }, "warning");
  redirect(`/platform/plans?saved=${id}`);
}

// ── Subscriptions & billing ─────────────────────────────────────────────
export async function updateSubscription(schoolId: number, form: FormData) {
  const user = await superAdmin();
  const back = `/platform/billing?school=${schoolId}`;
  const d = z.object({ plan_id: z.coerce.number().int().positive(), billing_cycle: z.enum(["monthly", "yearly"]), renews_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`${back}&error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  const [plan] = await sql<{ price_monthly: number; price_yearly: number | null }[]>`select price_monthly::float, price_yearly::float from subscription_plans where id = ${d.data.plan_id} and is_active`;
  if (!plan) redirect(`${back}&error=plan_id`);
  if (await planChangeBlocker(schoolId, d.data.plan_id)) redirect(`${back}&error=limit`);
  const amount = periodPrice(plan, d.data.billing_cycle);
  const [prev] = await sql<{ plan_id: number }[]>`select plan_id from subscriptions where school_id = ${schoolId}`;
  await sql`update subscriptions set plan_id = ${d.data.plan_id}, billing_cycle = ${d.data.billing_cycle}, renews_on = ${d.data.renews_on}, amount = ${amount} where school_id = ${schoolId}`;
  await sql`update schools set plan_id = ${d.data.plan_id} where id = ${schoolId}`;
  await voidOpenRenewals(schoolId, "The subscription was changed");
  await audit({ id: user.id, schoolId }, "subscription.updated", "school", schoolId, { from: prev?.plan_id, ...d.data, amount }, "warning");
  redirect(`${back}&saved=1`);
}

export async function setPlatformInvoice(id: number, status: "paid" | "void", form: FormData) {
  const user = await superAdmin();
  const settlement = String(form.get(`settlement_${id}`) ?? "").trim();
  if (status === "paid" && (settlement.length < 5 || settlement.length > 120)) redirect("/platform/billing?error=settlement");
  const [inv] = await sql<{ school_id: number; status: string }[]>`select school_id, status from platform_invoices where id = ${id}`;
  if (!inv || !["open", "overdue"].includes(inv.status)) redirect("/platform/billing?error=invoice");
  if (status === "paid") {
    // Applies the plan and months the invoice pays for, once.
    const r = await applyPlatformPayment(id, settlement);
    if (!r.ok) redirect(`/platform/billing?school=${inv.school_id}&error=${r.error}`);
  } else if (!(await voidPlatformInvoice(id))) redirect("/platform/billing?error=invoice");
  await audit({ id: user.id, schoolId: inv.school_id }, `platform_invoice.${status}`, "platform_invoice", id, {}, "warning");
  redirect(`/platform/billing?school=${inv.school_id}&invoice=${status}`);
}

/** Issue renewal invoices, flag overdue ones and move lapsed subscriptions along (same as the daily job). */
export async function runBilling() {
  const user = await superAdmin();
  const r = await runSubscriptionLifecycle();
  await audit({ id: user.id, schoolId: null }, "billing.run", "platform", "", r, "warning");
  redirect(`/platform/billing?ran=${r.renewals}-${r.overdue}`);
}

export async function resolveTicket(id: number) {
  const user = await superAdmin();
  await sql`update support_tickets set status = 'resolved' where id = ${id}`;
  await audit({ id: user.id, schoolId: null }, "ticket.resolved", "support_ticket", id);
  redirect("/platform?resolved=1");
}

// ── Demo bookings and website messages ──────────────────────────────────
const requestUpdate = z.object({
  status: z.enum(["new", "scheduled", "done", "closed"]),
  notes: z.string().trim().max(1000).optional().default(""),
});

export async function updateContactRequest(id: number, form: FormData) {
  const user = await superAdmin();
  const back = `/platform/demo-requests?open=${id}`;
  const d = requestUpdate.safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`${back}&error=status`);
  const [r] = await sql<{ id: number }[]>`
    update contact_requests set status = ${d.data.status}, notes = ${d.data.notes}, handled_by = ${user.id}, handled_at = now()
    where id = ${id} returning id`;
  if (!r) redirect("/platform/demo-requests");
  await audit(user, "website.request_updated", "contact_request", id, { status: d.data.status });
  revalidatePath("/platform");
  redirect(`${back}&saved=1`);
}
