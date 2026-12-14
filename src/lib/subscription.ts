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
      (select count(*) from students where school_id = sc.id and status = 'active')::int as students,
      (select count(*) from employees where school_id = sc.id and status <> 'resigned')::int as staff,
      (select count(*) from campuses where school_id = sc.id and status = 'active')::int as campuses
    from schools sc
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

/** Usage that a new plan must fit before a downgrade is allowed. */
export async function planChangeBlocker(schoolId: number, planId: number) {
  const [plan] = await sql<{ max_students: number; max_staff: number | null; max_campuses: number }[]>`select max_students, max_staff, max_campuses from subscription_plans where id = ${planId}`;
  if (!plan) return "plan" as const;
  return downgradeBlocker((await getEntitlements(schoolId)).usage, plan);
}

export { periodPrice };

/**
 * A platform invoice was paid: apply what it pays for (plan, cycle, months) and extend the period from today
 * or the current end date, whichever is later. Idempotent: an invoice is applied once.
 */
export async function applyPlatformPayment(invoiceId: number, settlementReference?: string) {
  return sql.begin(async (tx) => {
    const [inv] = await tx<{ school_id: number; plan_id: number | null; billing_cycle: string | null; months: number | null; amount: number }[]>`
      update platform_invoices set status = 'paid', paid_on = coalesce(paid_on, current_date), applied_at = now(), settlement_reference = coalesce(${settlementReference ?? null}, settlement_reference)
      where id = ${invoiceId} and applied_at is null and status in ('open','overdue','paid') returning school_id, plan_id, billing_cycle, months, amount::float`;
    if (!inv) return null;
    const months = inv.months ?? (inv.billing_cycle === "yearly" ? 12 : 1);
    await tx`
      update subscriptions set
        plan_id = coalesce(${inv.plan_id}, plan_id),
        billing_cycle = coalesce(${inv.billing_cycle}, billing_cycle),
        amount = case when ${inv.plan_id}::int is not null then ${inv.amount} else amount end,
        status = 'active', cancelled_at = null, pending_plan_id = null,
        renews_on = greatest(renews_on, current_date) + make_interval(months => ${months})
      where school_id = ${inv.school_id}`;
    await tx`update schools set plan_id = coalesce(${inv.plan_id}, plan_id), status = case when status = 'trial' then 'active' else status end where id = ${inv.school_id}`;
    // Still owing older invoices keeps the account flagged past due.
    await tx`update subscriptions set status = 'past_due' where school_id = ${inv.school_id} and exists (select 1 from platform_invoices where school_id = ${inv.school_id} and status = 'overdue')`;
    return inv.school_id;
  });
}

/**
 * Daily lifecycle job (cron): moves subscriptions through trial → active → past due → expired by date, issues
 * renewal invoices a week before the period ends, and flags overdue invoices. Never deletes school data.
 */
export async function runSubscriptionLifecycle() {
  const overdue = await sql`update platform_invoices set status = 'overdue' where status = 'open' and due_on < current_date returning id`;
  const pastDue = await sql`
    update subscriptions s set status = 'past_due' from subscription_plans p
    where p.id = s.plan_id and s.status = 'active' and (s.renews_on < current_date or exists (select 1 from platform_invoices i where i.school_id = s.school_id and i.status = 'overdue'))
    returning s.school_id`;
  const expired = await sql`
    update subscriptions s set status = 'expired' from subscription_plans p
    where p.id = s.plan_id and s.status in ('trial','active','past_due','cancelled') and s.renews_on + p.grace_days < current_date
    returning s.school_id`;
  const [{ n }] = await sql<{ n: number }[]>`select coalesce(max(nullif(regexp_replace(invoice_no, '\\D', '', 'g'), '')::int), 0) as n from platform_invoices`;
  const renewals = await sql`
    insert into platform_invoices (school_id, invoice_no, period, amount, status, issued_on, due_on, plan_id, billing_cycle, months, kind)
    select s.school_id, 'SP-INV-' || lpad((${n} + row_number() over (order by s.school_id))::text, 5, '0'),
      to_char(s.renews_on, 'Mon YYYY') || case when s.billing_cycle = 'yearly' then ' (annual)' else '' end,
      case when s.billing_cycle = 'yearly' then coalesce(p.price_yearly, p.price_monthly * 10) else p.price_monthly end,
      'open', current_date, s.renews_on, s.plan_id, s.billing_cycle, case when s.billing_cycle = 'yearly' then 12 else 1 end, 'renewal'
    from subscriptions s join subscription_plans p on p.id = coalesce(s.pending_plan_id, s.plan_id)
    where s.status in ('active','past_due') and not s.cancel_at_period_end and s.renews_on <= current_date + 7
      and not exists (select 1 from platform_invoices i where i.school_id = s.school_id and i.status in ('open','overdue') and i.kind = 'renewal')
      and (p.price_monthly > 0)
    returning id`;
  return { overdue: overdue.count, pastDue: pastDue.count, expired: expired.count, renewals: renewals.count };
}
