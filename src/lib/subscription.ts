import "server-only";
import { sql } from "./db";
import { todayISO } from "./format";
import { downgradeBlocker, effectiveSubscription, periodPrice, withinLimit, type Effective, type LimitKind } from "./subscription-core";

export type Entitlements = Effective & {
  plan: { id: number; name: string; max_students: number; max_staff: number | null; max_campuses: number; max_storage_mb: number | null; grace_days: number } | null;
  usage: Record<LimitKind, number>;
  renewsOn: string | null;
  status: string | null;
};

/** The school's plan, limits, current usage and effective subscription state. */
export async function getEntitlements(schoolId: number): Promise<Entitlements> {
  const [r] = await sql<{
    status: string | null; renews_on: string | null; school_status: string; plan_id: number | null; name: string | null; max_students: number | null;
    max_staff: number | null; max_campuses: number | null; max_storage_mb: number | null; grace_days: number | null; students: number; staff: number; campuses: number;
  }[]>`
    select sub.status, sub.renews_on::text, sc.status as school_status, p.id as plan_id, p.name, p.max_students, p.max_staff, p.max_campuses, p.max_storage_mb, p.grace_days,
      n.students, n.staff, n.campuses
    from schools sc cross join lateral school_counts(sc.id) n
    left join subscriptions sub on sub.school_id = sc.id
    left join subscription_plans p on p.id = coalesce(sub.plan_id, sc.plan_id)
    where sc.id = ${schoolId}`;
  const eff = effectiveSubscription({ status: r?.status ?? null, renewsOn: r?.renews_on ?? null, graceDays: r?.grace_days ?? 7, schoolStatus: r?.school_status, today: todayISO() });
  return {
    ...eff,
    status: r?.status ?? null,
    renewsOn: r?.renews_on ?? null,
    plan: r?.plan_id ? { id: r.plan_id, name: r.name!, max_students: r.max_students!, max_staff: r.max_staff, max_campuses: r.max_campuses!, max_storage_mb: r.max_storage_mb, grace_days: r.grace_days ?? 7 } : null,
    usage: { students: r?.students ?? 0, staff: r?.staff ?? 0, campuses: r?.campuses ?? 0 },
  };
}

const LABEL: Record<LimitKind, string> = { students: "active students", staff: "staff members", campuses: "campuses" };

/** Server-side plan limit check used before anything that adds students, staff or campuses. */
export async function checkLimit(schoolId: number, kind: LimitKind, adding = 1): Promise<{ ok: true } | { ok: false; message: string }> {
  const e = await getEntitlements(schoolId);
  if (!e.plan) return { ok: true };
  const max = kind === "students" ? e.plan.max_students : kind === "staff" ? e.plan.max_staff : e.plan.max_campuses;
  if (withinLimit(e.usage[kind], max, adding)) return { ok: true };
  return { ok: false, message: `Your ${e.plan.name} plan allows ${max!.toLocaleString()} ${LABEL[kind]} and you have ${e.usage[kind].toLocaleString()}. Upgrade the plan in Billing to add more.` };
}

/** Megabytes of uploaded documents the school keeps, and what its plan allows (null: no limit). */
export async function getStorage(schoolId: number) {
  const [r] = await sql<{ used: number; max: number | null }[]>`select coalesce((select sum(size) from uploads where school_id = ${schoolId} and removed_at is null), 0)::float / 1048576 as used, p.max_storage_mb as max
    from schools sc left join subscriptions sub on sub.school_id = sc.id left join subscription_plans p on p.id = coalesce(sub.plan_id, sc.plan_id) where sc.id = ${schoolId}`;
  return { used: r?.used ?? 0, max: r?.max ?? null };
}
/** Asked before staff add a document. Applicants and families are never refused for it: their papers and payment proofs have to arrive. */
export async function storageFull(schoolId: number, bytes: number) {
  const { used, max } = await getStorage(schoolId);
  return !withinLimit(used, max, bytes / 1048576);
}

/** Usage that a new plan must fit before a downgrade is allowed. */
export async function planChangeBlocker(schoolId: number, planId: number) {
  const [plan] = await sql<{ max_students: number; max_staff: number | null; max_campuses: number }[]>`select max_students, max_staff, max_campuses from subscription_plans where id = ${planId}`;
  if (!plan) return "plan" as const;
  return downgradeBlocker((await getEntitlements(schoolId)).usage, plan);
}

export { periodPrice };

export type PlatformPayment = { ok: true; schoolId: number } | { ok: false; error: "invoice" | "settlement_used" };

/**
 * A platform invoice was paid: apply what it says, once. The invoice's own plan, price, cycle and months count, whatever the plan costs today.
 *
 * The paid period continues where the last one ended when the school pays in time or within the grace period, so nobody gains or
 * loses days. After that the school was read-only, and the period starts on the day of payment; the invoice then shows those dates.
 */
export async function applyPlatformPayment(invoiceId: number, settlementReference?: string): Promise<PlatformPayment> {
  const reference = settlementReference?.trim().replace(/\s+/g, " ") ?? null;
  return sql.begin(async (tx): Promise<PlatformPayment> => {
    if (reference) {
      await tx`select pg_advisory_xact_lock(hashtext('schoolpay.platform_settlement'), hashtext(lower(${reference})))`;
      const [used] = await tx`select 1 from platform_invoices where lower(settlement_reference) = lower(${reference}) and id <> ${invoiceId} and status = 'paid'`;
      if (used) return { ok: false, error: "settlement_used" };
    }
    const [inv] = await tx<{ school_id: number; plan_id: number | null; billing_cycle: string | null; months: number | null; amount: number; kind: string }[]>`
      update platform_invoices set status = 'paid', paid_on = coalesce(paid_on, current_date), applied_at = now(), settlement_reference = coalesce(${reference}, settlement_reference)
      where id = ${invoiceId} and applied_at is null and status in ('open','overdue') returning school_id, plan_id, billing_cycle, months, amount::float, kind`;
    if (!inv) return { ok: false, error: "invoice" };
    const months = inv.months ?? (inv.billing_cycle === "yearly" ? 12 : 1);
    const [period] = await tx<{ starts: string; ends: string }[]>`
      with base as (select case when current_date <= s.renews_on + p.grace_days then s.renews_on else current_date - 1 end as day
        from subscriptions s join subscription_plans p on p.id = s.plan_id where s.school_id = ${inv.school_id} for update of s)
      select (day + 1)::text as starts, (day + make_interval(months => ${months}))::date::text as ends from base`;
    if (!period) return { ok: false, error: "invoice" };
    await tx`update platform_invoices set period_start = ${period.starts}, period_end = ${period.ends} where id = ${invoiceId}`;
    // A paid request replaces an unpaid renewal of the old plan: the school doesn't owe both for the same time.
    if (inv.kind === "upgrade") await tx`update platform_invoices set status = 'void', void_reason = 'Replaced by the plan change' where school_id = ${inv.school_id} and kind = 'renewal' and status in ('open','overdue')`;
    await tx`
      update subscriptions set
        plan_id = coalesce(${inv.plan_id}, plan_id),
        billing_cycle = coalesce(${inv.billing_cycle}, billing_cycle),
        amount = case when ${inv.plan_id}::int is not null then ${inv.amount} else amount end,
        status = case when exists (select 1 from platform_invoices where school_id = ${inv.school_id} and status = 'overdue' and kind <> 'upgrade') then 'past_due' else 'active' end,
        cancelled_at = null, renews_on = ${period.ends},
        -- A renewal leaves a request that is still waiting alone.
        pending_plan_id = case when exists (select 1 from platform_invoices where school_id = ${inv.school_id} and kind = 'upgrade' and status in ('open','overdue')) then pending_plan_id end
      where school_id = ${inv.school_id}`;
    await tx`update schools set plan_id = coalesce(${inv.plan_id}, plan_id), status = case when status = 'trial' then 'active' else status end where id = ${inv.school_id}`;
    return { ok: true, schoolId: inv.school_id };
  });
}

/** Cancels an unpaid invoice. Only a cancelled plan request ends the wait for that plan. */
export async function voidPlatformInvoice(id: number, reason = "Cancelled by the platform") {
  return sql.begin(async (tx) => {
    const [inv] = await tx<{ school_id: number; kind: string }[]>`update platform_invoices set status = 'void', void_reason = ${reason} where id = ${id} and status in ('open','overdue') and applied_at is null returning school_id, kind`;
    if (inv?.kind === "upgrade") await tx`update subscriptions set pending_plan_id = null where school_id = ${inv.school_id}`;
    return Boolean(inv);
  });
}

/** The plan, cycle or dates were changed by hand, so an unpaid renewal no longer says the right thing. The daily job issues a new one. */
export const voidOpenRenewals = (schoolId: number, reason: string) =>
  sql`update platform_invoices set status = 'void', void_reason = ${reason} where school_id = ${schoolId} and kind = 'renewal' and status in ('open','overdue')`;

/**
 * Daily lifecycle job (cron): trial → active → past due → expired by date, renewal invoices a week before the period or trial
 * ends, and overdue invoices. Never deletes school data. Safe to run twice, or from two servers at once.
 *
 * A renewal is always for the plan the school has now, at that plan's price. A plan change that is still waiting has an invoice of its
 * own; whichever is paid counts, and paying the change cancels the unpaid renewal.
 */
export async function runSubscriptionLifecycle() {
  const renewals = await sql`
    insert into platform_invoices (school_id, invoice_no, period, amount, status, issued_on, due_on, plan_id, plan_name, billing_cycle, months, kind, period_start, period_end)
    select d.school_id, next_platform_invoice_no(), d.name || ' · ' || to_char(d.starts, 'DD Mon YYYY') || ' to ' || to_char(d.ends, 'DD Mon YYYY'), d.price, 'open', current_date, greatest(d.renews_on, current_date),
      d.plan_id, d.name, d.billing_cycle, d.months, 'renewal', d.starts, d.ends
    from (select s.school_id, s.plan_id, p.name, s.billing_cycle, s.renews_on, m.months, s.renews_on + 1 as starts, (s.renews_on + make_interval(months => m.months))::date as ends,
        case when s.billing_cycle = 'yearly' then coalesce(p.price_yearly, p.price_monthly * 10) else p.price_monthly end as price
      from subscriptions s join subscription_plans p on p.id = s.plan_id cross join lateral (select case when s.billing_cycle = 'yearly' then 12 else 1 end as months) m
      where s.status in ('trial','active','past_due') and not s.cancel_at_period_end and s.renews_on <= current_date + 7 and s.renews_on + p.grace_days >= current_date
        and not exists (select 1 from platform_invoices i where i.school_id = s.school_id and i.status in ('open','overdue') and i.kind = 'renewal')
      order by s.school_id) d
    where d.price > 0
    on conflict (school_id, period_start) where kind = 'renewal' and status in ('open','overdue') and period_start is not null do nothing
    returning id`;
  const overdue = await sql`update platform_invoices set status = 'overdue' where status = 'open' and due_on < current_date returning id`;
  const pastDue = await sql`
    update subscriptions s set status = 'past_due'
    where s.status = 'active' and (s.renews_on < current_date or exists (select 1 from platform_invoices i where i.school_id = s.school_id and i.status = 'overdue' and i.kind <> 'upgrade'))
    returning s.school_id`;
  const expired = await sql`
    update subscriptions s set status = 'expired' from subscription_plans p
    where p.id = s.plan_id and s.status in ('trial','active','past_due','cancelled') and s.renews_on + p.grace_days < current_date
    returning s.school_id`;
  return { overdue: overdue.count, pastDue: pastDue.count, expired: expired.count, renewals: renewals.count };
}
