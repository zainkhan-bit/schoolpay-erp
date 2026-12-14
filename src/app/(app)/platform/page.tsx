import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { ArrowLink, Button } from "@/components/ui/button";
import { Bars } from "@/components/ui/bars";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { RecordList, RecordRow } from "@/components/ui/list";
import { StatCard } from "@/components/ui/stat";
import { resolveTicket } from "@/lib/actions/platform";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, num, pkr, todayISO } from "@/lib/format";
import { listTenants, platformHealth, tenantFlag } from "@/lib/queries/platform";

export const metadata: Metadata = { title: "Platform overview · School Pay" };

export default async function PlatformOverview({ searchParams }: PageProps<"/platform">) {
  await requireUser(["super_admin"]);
  const sp = await searchParams;
  const today = todayISO();
  const [tenants, health, revenue, tickets, signups] = await Promise.all([
    listTenants(),
    platformHealth(),
    sql<{ label: string; value: number }[]>`
      select to_char(m, 'Mon') as label, coalesce((select sum(amount) from platform_invoices where status = 'paid' and date_trunc('month', issued_on) = m), 0)::float as value
      from generate_series(date_trunc('month', current_date) - interval '5 months', date_trunc('month', current_date), interval '1 month') m order by m`,
    sql<{ id: number; subject: string; priority: string; status: string; school: string; created_at: string }[]>`
      select t.id, t.subject, t.priority, t.status, s.name as school, t.created_at::text from support_tickets t join schools s on s.id = t.school_id where t.status <> 'resolved' order by t.created_at desc limit 5`,
    sql<{ n: number; ready: number; demos: number }[]>`select count(*) filter (where status in ('new','ready','needs_info'))::int as n, count(*) filter (where status = 'ready')::int as ready,
      (select count(*) from contact_requests where kind = 'demo' and status = 'new')::int as demos from signup_requests`,
  ]);
  const mrr = tenants.filter((t) => t.sub_status === "active").reduce((a, t) => a + (t.billing_cycle === "yearly" ? (t.amount ?? 0) / 12 : t.amount ?? 0), 0);
  const attention = tenants.map((t) => ({ t, f: tenantFlag(t, today) })).filter((x) => !["active", "trial"].includes(x.f.label.toLowerCase()) || x.f.label === "Trial due");
  return (
    <>
      <PageHeader title="Platform overview" subtitle="Every tenant, subscription and service at a glance" />
      {sp.resolved && <div className="mb-4"><Notice>Ticket resolved.</Notice></div>}
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Schools" value={tenants.length} note={`${tenants.filter((t) => t.status === "active").length} active · ${tenants.filter((t) => t.status === "trial").length} trial`} live />
        <StatCard label="Students on platform" value={num(tenants.reduce((a, t) => a + t.students, 0))} note={`${num(tenants.reduce((a, t) => a + t.staff, 0))} staff accounts`} tone="blue" />
        <StatCard label="Monthly recurring revenue" value={pkr(mrr, { compact: true })} note={`${tenants.filter((t) => t.overdue).length} schools overdue`} />
        <StatCard label="Signup requests" value={signups[0].n} note={`${signups[0].ready} ready to approve · ${signups[0].demos} new demo bookings`} tone={signups[0].ready || signups[0].demos ? "amber" : "brand"} />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_388px]">
        <div className="space-y-6">
          <Card className="p-6">
            <CardHeader title="Needs attention" subtitle="Suspended, overdue, sync alerts and trials ending" action={<ArrowLink href="/platform/schools">All schools</ArrowLink>} />
            <RecordList empty="All tenants are healthy.">
              {attention.map(({ t, f }) => <RecordRow key={t.id} item={t.name} detail={`${t.city} · ${t.plan ?? "No plan"}`} status={<StatusBadge status={f.status} label={f.label} />} action={<Link className="font-bold text-brand" href={`/platform/schools/${t.id}`}>{f.action} →</Link>} />)}
            </RecordList>
          </Card>
          <Card className="p-6">
            <CardHeader title="Subscription revenue" subtitle="Platform invoices paid, last 6 months" action={<ArrowLink href="/platform/billing">Billing</ArrowLink>} />
            <div className="mt-4"><Bars data={revenue} format={(v) => pkr(v, { compact: true })} /></div>
          </Card>
        </div>
        <div className="space-y-6">
          <Card className="p-6">
            <CardHeader title="Service health" action={<ArrowLink href="/platform/audit">Audit & health</ArrowLink>} />
            <dl className="mt-4 space-y-2 text-[12px]">
              {[["Database response", `${health.dbMs} ms`], ["Database size", health.db_size], ["Active sessions", num(health.sessions)], ["Notification deliveries with failures", num(health.failed_jobs)], ["Critical alerts (7 days)", num(health.alerts)]].map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-muted">{k}</dt><dd className="font-bold text-ink">{v}</dd></div>)}
            </dl>
          </Card>
          <Card className="p-6">
            <CardHeader title="Support tickets" subtitle={`${tickets.length} open`} action={<Link href="/support" className="text-[11px] font-bold text-brand">All tickets →</Link>} />
            <ul className="mt-3 divide-y divide-line">
              {tickets.length === 0 && <li className="py-2 text-[12px] text-muted">No open tickets.</li>}
              {tickets.map((t) => (
                <li key={t.id} className="flex items-start justify-between gap-2 py-3 text-[12px]">
                  <div><a href={`/support/${t.id}`} className="font-bold text-ink hover:text-brand">{t.subject}</a><p className="text-muted">{t.school} · {ago(t.created_at)} <Badge tone={t.priority === "high" ? "coral" : "gray"}>{t.priority}</Badge></p></div>
                  <form action={resolveTicket.bind(null, t.id)}><Button size="sm" variant="secondary">Resolve</Button></form>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
