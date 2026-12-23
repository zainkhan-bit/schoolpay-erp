import "server-only";
import { sql } from "../db";

export type TenantRow = {
  id: number; name: string; city: string; status: string; sync_status: string; created_at: string; plan: string | null;
  sub_status: string | null; renews_on: string | null; amount: number | null; billing_cycle: string | null;
  students: number; staff: number; overdue: number; last_login: string | null;
};

/** The sync state comes from the last verified attendance import of a school that has devices, never from a hand-set flag. */
export async function listTenants() {
  return sql<TenantRow[]>`
    select s.id, s.name, s.city, s.status, case when c.devices = 0 or c.last_sync > now() - interval '3 days' then 'healthy' when c.last_sync > now() - interval '7 days' then 'degraded' else 'failing' end as sync_status, s.created_at::text, p.name as plan, sub.status as sub_status, sub.renews_on::text, sub.amount::float, sub.billing_cycle,
      c.students,
      (select count(*) from users u where u.school_id = s.id and u.role not in ('parent','student'))::int as staff,
      (select count(*) from platform_invoices pi where pi.school_id = s.id and pi.status = 'overdue')::int as overdue,
      (select max(u.last_login_at)::text from users u where u.school_id = s.id) as last_login
    from schools s cross join lateral school_counts(s.id) c left join subscriptions sub on sub.school_id = s.id left join subscription_plans p on p.id = sub.plan_id order by s.name`;
}

/** The one label that best describes what a tenant needs right now (Figma 13 status column). */
export function tenantFlag(t: TenantRow, today: string) {
  if (t.status === "suspended") return { status: "suspended", label: "Suspended", action: "Review" };
  if (t.overdue) return { status: "overdue", label: "Overdue", action: "Review" };
  if (t.sync_status !== "healthy") return { status: t.sync_status, label: "Sync alert", action: "Diagnose" };
  if (t.status === "trial" && t.renews_on && t.renews_on <= addDays(today, 14)) return { status: "trial", label: "Trial due", action: "Review" };
  if (t.status === "trial") return { status: "trial", label: "Trial", action: "Manage" };
  return { status: "active", label: "Active", action: "Manage" };
}

export function addDays(iso: string, days: number) {
  const d = new Date(iso + "T12:00:00");
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function platformHealth() {
  const t0 = performance.now();
  const [r] = await sql<{ failed_jobs: number; queued_jobs: number; alerts: number; sessions: number; db_size: string; connections: number }[]>`
    select (select count(*) from notification_jobs where status = 'sent' and delivered < recipients)::int as failed_jobs,
      (select count(*) from notification_jobs where status = 'scheduled' and scheduled_for < now() - interval '10 minutes')::int as queued_jobs,
      (select count(*) from audit_log where severity = 'critical' and created_at > now() - interval '7 days')::int as alerts,
      (select count(*) from sessions where expires_at > now())::int as sessions,
      pg_size_pretty(pg_database_size(current_database())) as db_size,
      (select count(*) from pg_stat_activity where datname = current_database())::int as connections`;
  const dbMs = Math.round(performance.now() - t0);
  return { ...r, dbMs };
}
