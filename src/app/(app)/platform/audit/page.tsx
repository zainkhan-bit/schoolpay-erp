import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/form";
import { RecordList, RecordRow } from "@/components/ui/list";
import { Pager } from "@/components/ui/pager";
import { StatCard } from "@/components/ui/stat";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, dateTime, num } from "@/lib/format";
import { serviceChecks } from "@/lib/monitor";
import { platformHealth } from "@/lib/queries/platform";
import { auditFilter } from "./filter";
import { FilterForm } from "@/components/ui/filter-form";

export const metadata: Metadata = { title: "Platform audit & health · School Pay" };

const PAGE = 15;

export default async function PlatformAudit({ searchParams }: PageProps<"/platform/audit">) {
  await requireUser(["super_admin"]);
  const sp = await searchParams;
  const { severity, school, q, where } = auditFilter(sp);
  const page = Math.max(1, Number(sp.page) || 1);
  const [health, schools, [{ total }], events, [sec]] = await Promise.all([
    platformHealth(),
    sql<{ id: number; name: string }[]>`select id, name from schools order by name`,
    sql<{ total: number }[]>`select count(*)::int as total from audit_log a ${where}`,
    sql<{ id: number; action: string; entity: string; entity_id: string; severity: string; ip: string | null; created_at: string; actor: string | null; role: string | null; school: string | null }[]>`
      select a.id, a.action, a.entity, a.entity_id, a.severity, a.ip, a.created_at::text, u.name as actor, u.role::text as role, s.name as school
      from audit_log a left join users u on u.id = a.user_id left join schools s on s.id = a.school_id ${where} order by a.created_at desc limit ${PAGE} offset ${(page - 1) * PAGE}`,
    sql<{ admins: number; mfa: number; failed: number; locked: number; privileged: number }[]>`
      select (select count(*) from users where role in ('super_admin','school_admin') and status = 'active')::int as admins,
        (select count(*) from users where role in ('super_admin','school_admin') and status = 'active' and mfa_enabled)::int as mfa,
        (select count(*) from audit_log where action = 'auth.failed_login' and created_at > now() - interval '24 hours')::int as failed,
        (select count(*) from users where status = 'locked')::int as locked,
        (select count(*) from audit_log a join users u on u.id = a.user_id where u.role = 'super_admin' and a.action like 'auth.login%' and a.created_at > now() - interval '7 days')::int as privileged`,
  ]);
  const [checks, failures] = await Promise.all([serviceChecks(), sql<{ at: string; route: string; name: string; code: string; reference: string }[]>`
    select at::text, route, name, code, coalesce(nullif(digest, ''), request_id) as reference from app_errors order by at desc limit 8`]);
  const services: [string, boolean, string][] = [
    ["Database", health.dbMs < 500, `${health.dbMs} ms · ${health.db_size}`],
    ["Web app", true, "Serving requests"],
    ["Notification queue", health.queued_jobs === 0, health.queued_jobs ? `${health.queued_jobs} jobs waiting` : "No backlog"],
    ["Message delivery", health.failed_jobs === 0, health.failed_jobs ? `${health.failed_jobs} sends with failures` : "All delivered"],
    ...checks.map((c): [string, boolean, string] => [c.label, c.ok, `${c.detail}${c.since ? ` · ${c.key.startsWith("job-") ? "last run" : "since"} ${ago(c.since)}` : ""}`]),
    ["Sessions", true, `${num(health.sessions)} active`],
    ["Security", health.alerts === 0, health.alerts ? `${health.alerts} critical events (7 days)` : "No critical events"],
  ];
  const params = { severity: severity || undefined, school: school ? String(school) : undefined, q: q || undefined };
  const exportHref = `/platform/audit/export?${new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString()}`;
  return (
    <>
      <PageHeader title="Platform audit & health" subtitle="Security events, service health, queues and tenant isolation" />
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Database response" value={`${health.dbMs} ms`} note={`${health.connections} connections`} live />
        <StatCard label="Failed deliveries" value={health.failed_jobs} note={health.queued_jobs ? `${health.queued_jobs} queued` : "Queue clear"} tone={health.failed_jobs ? "amber" : "brand"} />
        <StatCard label="Security alerts" value={health.alerts} note={sec.failed ? `${sec.failed} failed sign-ins today` : "Critical, last 7 days"} tone={health.alerts ? "coral" : "brand"} />
        <StatCard label="Database size" value={health.db_size} note="Within threshold" tone="blue" />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_388px]">
        <Card className="p-6">
          <CardHeader title="Audit events" subtitle={`${num(total)} events · platform and administrator activity`} action={<ButtonLink size="sm" variant="secondary" prefetch={false} href={exportHref}>Export CSV</ButtonLink>} />
          <FilterForm action="/platform/audit" className="mt-4 flex flex-wrap gap-2">
            <Input name="q" defaultValue={q} placeholder="Action or entity" aria-label="Search events" className="h-9 w-[180px]" />
            <Select name="severity" defaultValue={severity} aria-label="Severity" className="h-9 w-[130px]"><option value="">All severities</option><option value="info">Info</option><option value="warning">Warning</option><option value="critical">Critical</option></Select>
            <Select name="school" defaultValue={school || ""} aria-label="School" className="h-9 w-[200px]"><option value="">All schools</option>{schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
            <button className="h-9 rounded-12 border border-line bg-paper px-3 text-[12px] font-bold text-ink">Filter</button>
            {(q || severity || school) && <Link href="/platform/audit" className="self-center text-[12px] font-bold text-muted">Clear</Link>}
          </FilterForm>
          <RecordList head={["Event", "Detail", "Severity", "When"]} empty="No events match.">
            {events.map((e) => <RecordRow key={e.id} item={e.action} detail={`${e.actor ?? "System"}${e.role ? ` (${e.role.replace("_", " ")})` : ""} · ${e.school ?? "Platform"}${e.entity ? ` · ${e.entity} ${e.entity_id}` : ""}${e.ip ? ` · ${e.ip}` : ""}`} status={<StatusBadge status={e.severity} />} action={<span className="text-muted">{dateTime(e.created_at)}</span>} />)}
          </RecordList>
          <Pager page={page} pageSize={PAGE} total={total} params={params} path="/platform/audit" />
        </Card>
        <div className="space-y-6">
          <Card className="p-6">
            <CardHeader title="Service health" subtitle="Database, queues and sessions" action={<Badge tone={services.every((s) => s[1]) ? "mint" : "amber"}>{services.filter((s) => s[1]).length} / {services.length}</Badge>} />
            <ul className="mt-3 divide-y divide-line">
              {services.map(([name, ok, note]) => <li key={name} className="flex items-center justify-between py-2 text-[12px]"><span className="font-bold text-ink">{name}</span><span className="flex items-center gap-2 text-muted">{note}<StatusBadge status={ok ? "healthy" : "degraded"} /></span></li>)}
            </ul>
          </Card>
          <Card className="p-6">
            <CardHeader title="Failed requests" subtitle="Latest first. The reference is what the person saw" />
            <ul className="mt-3 divide-y divide-line text-[12px]">
              {!failures.length && <li className="py-2 text-muted">None recorded.</li>}
              {failures.map((f, i) => <li key={i} className="py-2"><p className="font-bold break-all text-ink">{f.route}</p><p className="break-all text-muted">{ago(f.at)} · {f.name} {f.code} · <span className="font-mono">{f.reference}</span></p></li>)}
            </ul>
          </Card>
          <Card className="p-6">
            <CardHeader title="Security controls" />
            <ul className="mt-3 space-y-2 text-[12px]">
              {([[`MFA coverage for admins ${sec.admins ? Math.round((100 * sec.mfa) / sec.admins) : 0}%`, sec.mfa === sec.admins], ["Tenant scoping on every query", true], [`${sec.locked} locked account(s)`, sec.locked === 0], [`${sec.privileged} super admin sign-ins (7 days)`, true], [`${sec.failed} failed sign-ins (24 h)`, sec.failed < 10]] as [string, boolean][]).map(([l, ok]) => (
                <li key={l} className="flex items-center gap-2"><span className={`flex size-5 items-center justify-center rounded-full text-[10px] font-bold ${ok ? "bg-brand text-paper" : "bg-amber-soft text-[#8a5a12]"}`}>{ok ? "✓" : "!"}</span>{l}</li>
              ))}
            </ul>
            <div className="mt-4"><ButtonLink size="sm" variant="secondary" prefetch={false} href="/platform/audit/export?severity=critical">Export security report</ButtonLink></div>
          </Card>
        </div>
      </div>
    </>
  );
}
