import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/form";
import { RecordList, RecordRow } from "@/components/ui/list";
import { StatCard } from "@/components/ui/stat";
import { requireUser } from "@/lib/auth";
import { todayISO } from "@/lib/format";
import { addDays, listTenants, tenantFlag, type TenantRow } from "@/lib/queries/platform";

export const metadata: Metadata = { title: "Schools · School Pay" };

const FILTERS: [string, string, (t: TenantRow, today: string) => boolean][] = [
  ["active", "Active schools", (t) => t.status === "active"],
  ["trial", "Trial ending soon", (t, d) => t.status === "trial" && !!t.renews_on && t.renews_on <= addDays(d, 14)],
  ["overdue", "Payment overdue", (t) => t.overdue > 0 || t.status === "suspended"],
  ["sync", "Sync unhealthy", (t) => t.sync_status !== "healthy"],
  ["recent", "Recently created", (t, d) => t.created_at.slice(0, 10) >= addDays(d, -30)],
];

export default async function Schools({ searchParams }: PageProps<"/platform/schools">) {
  await requireUser(["super_admin"]);
  const sp = await searchParams;
  const today = todayISO();
  const all = await listTenants();
  const q = typeof sp.q === "string" ? sp.q.trim().toLowerCase() : "";
  const filter = FILTERS.find((f) => f[0] === sp.filter);
  const rows = all.filter((t) => (!filter || filter[2](t, today)) && (!q || `${t.name} ${t.city}`.toLowerCase().includes(q)));
  const trialSoon = all.filter((t) => FILTERS[1][2](t, today));
  return (
    <>
      <PageHeader title="Schools" subtitle="Create, configure, suspend and support every tenant" actions={<ButtonLink href="/platform/schools/new" size="sm">Create school</ButtonLink>} />
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total schools" value={all.length} note={`${all.filter((t) => t.status === "active").length} active`} />
        <StatCard label="Trial schools" value={all.filter((t) => t.status === "trial").length} note={`${trialSoon.length} expire within 14 days`} tone="blue" />
        <StatCard label="Suspended" value={all.filter((t) => t.status === "suspended").length} note="Payment overdue or policy" tone="coral" />
        <StatCard label="Sync issues" value={all.filter((t) => t.sync_status !== "healthy").length} note="Need investigation" tone="amber" />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_388px]">
        <Card className="p-6">
          <CardHeader title="School directory" subtitle={filter ? `${filter[1]} · ${rows.length}` : "Tenant-scoped records and operational status"}
            action={<form className="flex gap-2">{filter && <input type="hidden" name="filter" value={filter[0]} />}<Input name="q" defaultValue={q} placeholder="Search name or city" aria-label="Search schools" className="h-9 w-[200px]" /></form>} />
          <RecordList empty="No schools match.">
            {rows.map((t) => {
              const f = tenantFlag(t, today);
              return <RecordRow key={t.id} item={t.name} detail={`${t.city} · ${t.plan ?? "No plan"}${t.status === "trial" ? " trial" : ""} · ${t.students} students`} status={<StatusBadge status={f.status} label={f.label} />} action={<Link href={`/platform/schools/${t.id}`} className="font-bold text-brand">{f.action} →</Link>} />;
            })}
          </RecordList>
        </Card>
        <div className="space-y-6">
          <Card className="p-6">
            <CardHeader title="Create school" subtitle="Provision a secure tenant" action={<Badge tone="blue">3 steps</Badge>} />
            <ol className="mt-4 space-y-2 text-[12px] text-muted"><li>1. School identity and city</li><li>2. Principal account (they set their own password)</li><li>3. Plan with a 14-day trial licence</li></ol>
            <div className="mt-4"><ButtonLink href="/platform/schools/new">Start setup</ButtonLink></div>
          </Card>
          <Card className="p-6">
            <CardHeader title="Quick filters" />
            <ul className="mt-3">
              {FILTERS.map(([k, label, fn]) => (
                <li key={k}><Link href={sp.filter === k ? "/platform/schools" : `/platform/schools?filter=${k}`} aria-current={sp.filter === k ? "page" : undefined} className={`flex items-center justify-between border-b border-line py-3 text-[12px] font-bold last:border-0 ${sp.filter === k ? "text-brand" : "text-ink hover:text-brand"}`}>{label}<span className="text-muted">{all.filter((t) => fn(t, today)).length}</span></Link></li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
