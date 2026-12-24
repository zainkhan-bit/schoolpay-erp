import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { RecordList, RecordRow } from "@/components/ui/list";
import { RecoveryForm, RecoveryResult } from "@/components/features/recovery";
import { StatCard } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { extendLicense, setSchoolStatus } from "@/lib/actions/platform";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { keptLink } from "@/lib/flash-link";
import { ago, date, dateTime, num, todayISO } from "@/lib/format";
import { listTenants } from "@/lib/queries/platform";

export const metadata: Metadata = { title: "School detail · School Pay" };

const ERRORS: Record<string, string> = { confirm: "Type the school’s exact name to confirm suspension.", reason: "Give a reason for suspending (at least 5 characters).", days: "Choose how many days to extend." };

export default async function SchoolDetail({ params, searchParams }: PageProps<"/platform/schools/[id]">) {
  await requireUser(["super_admin"]);
  const id = Number((await params).id);
  const sp = await searchParams;
  const t = (await listTenants()).find((x) => x.id === id);
  if (!t) notFound();
  const today = todayISO();
  const [[info], admins, [counts], events] = await Promise.all([
    sql<{ phone: string | null; email: string | null; address: string | null; slug: string }[]>`select phone, email, address, slug from schools where id = ${id}`,
    sql<{ id: number; name: string; email: string; mfa_enabled: boolean; status: string; last_login_at: string | null }[]>`select id, name, email, mfa_enabled, status, last_login_at::text from users where school_id = ${id} and role = 'school_admin' order by id`,
    sql<{ sections: number; teachers: number; families: number; devices: number; last_sync: string | null; gateways: number; templates: number; cross: number }[]>`
      select n.sections, (select count(*) from users where school_id = ${id} and role = 'teacher')::int as teachers, n.families, n.devices, n.last_sync::text, n.gateways, n.templates, n.cross_links as cross
      from school_counts(${id}) n`,
    sql<{ action: string; severity: string; created_at: string; actor: string | null }[]>`select a.action, a.severity, a.created_at::text, u.name as actor from audit_log a left join users u on u.id = a.user_id where a.school_id = ${id} order by a.created_at desc limit 6`,
  ]);
  const daysLeft = t.renews_on ? Math.round((Date.parse(t.renews_on) - Date.parse(today)) / 864e5) : null;
  const identity = !!(info.phone && info.email);
  const mfaAll = admins.length > 0 && admins.every((a) => a.mfa_enabled);
  const err = typeof sp.error === "string" ? ERRORS[sp.error] : undefined;
  const invite = sp.created ? await keptLink(`school-${id}`) : null;

  return (
    <>
      <PageHeader title={t.name} subtitle="Tenant settings, licence controls and account health" actions={<><ButtonLink size="sm" variant="secondary" href="/platform/schools">All schools</ButtonLink><ButtonLink size="sm" variant="secondary" href={`/platform/billing?school=${id}`}>Subscription & billing</ButtonLink></>} />
      {sp.created && <div className="mb-4"><Notice>Tenant provisioned with a 14-day trial. {sp.delivery === "sent" && "Principal invitation sent."}{sp.delivery === "demo" && "The principal invitation is in demo mode."}{sp.delivery === "failed" && "Principal invitation delivery failed."}{invite && sp.delivery !== "sent" && <> Send the principal this one-time link to set their password (valid 7 days): <code className="break-all font-bold">{invite}</code></>}</Notice></div>}
      {sp.status && <div className="mb-4"><Notice tone={sp.status === "suspended" ? "amber" : "mint"}>School {String(sp.status) === "suspended" ? "suspended. All its users were signed out" : "reactivated"}.</Notice></div>}
      {sp.extended && <div className="mb-4"><Notice>Licence extended by {String(sp.extended)} days.</Notice></div>}
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Students" value={num(t.students)} note={`${counts.sections} sections`} />
        <StatCard label="Staff users" value={num(t.staff)} note={`${counts.teachers} teachers`} tone="blue" />
        <StatCard label="Subscription" value={t.plan ?? "None"} note={t.renews_on ? `${t.sub_status === "trial" ? "Trial ends" : "Renews"} ${date(t.renews_on + "T12:00:00")}` : "No subscription"} tone={t.sub_status === "past_due" ? "coral" : "brand"} />
        <StatCard label="Reported sync status" value={t.sync_status[0].toUpperCase() + t.sync_status.slice(1)} note={counts.last_sync ? `Last verified import ${ago(counts.last_sync)}` : "No verified imports"} tone={t.sync_status === "healthy" ? "brand" : t.sync_status === "degraded" ? "amber" : "coral"} />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_388px]">
        <div className="space-y-6">
          <Card className="p-6">
            <CardHeader title="Tenant configuration" subtitle="Administrative settings and licensed capabilities" />
            <RecordList>
              <RecordRow item="School identity" detail={`${info.email ?? "No email"} · ${info.phone ?? "No phone"} · /${info.slug}`} status={<StatusBadge status={identity ? "completed" : "pending"} label={identity ? "Complete" : "Incomplete"} />} action={<span className="text-muted">School admin edits</span>} />
              <RecordRow item="Principal account" detail={admins.length ? admins.map((a) => `${a.email}${a.mfa_enabled ? " · MFA" : ""}`).join(", ") : "No admin account"} status={<StatusBadge status={admins.some((a) => a.status === "active") ? "active" : "pending"} />} action={admins[0]?.last_login_at ? <span className="text-muted">{ago(admins[0].last_login_at)}</span> : <span className="text-muted">Never signed in</span>} />
              <RecordRow item="Offline sync" detail={`${counts.devices} biometric device(s)${counts.last_sync ? ` · ${ago(counts.last_sync)}` : ""}`} status={<StatusBadge status={t.sync_status} />} action={<span className="text-muted">From device imports</span>} />
              <RecordRow item="Parent portal" detail={`${num(counts.families)} linked families`} status={<StatusBadge status={counts.families ? "active" : "pending"} />} action={<span className="text-muted">—</span>} />
              <RecordRow item="Notifications & payments" detail={`${counts.templates} templates · ${counts.gateways} gateway(s) connected`} status={<StatusBadge status={counts.templates ? "active" : "pending"} />} action={<span className="text-muted">—</span>} />
              <RecordRow item="Backup status" detail="Not verified by this application" status={<StatusBadge status="pending" label="Unverified" />} action={<span className="text-muted">Check infrastructure</span>} />
            </RecordList>
          </Card>
          <Card className="p-6">
            <CardHeader title="Recent tenant activity" />
            <RecordList head={["Event", "By", "Severity", "When"]} empty="No activity recorded.">
              {events.map((e, i) => <RecordRow key={i} item={e.action} detail={e.actor ?? "System"} status={<StatusBadge status={e.severity} />} action={<span className="text-muted">{dateTime(e.created_at)}</span>} />)}
            </RecordList>
          </Card>
        </div>
        <div className="space-y-6">
          <Card className="p-6" id="license">
            <CardHeader title="Licence control" subtitle={`${t.plan ?? "No plan"} · ${t.status}`} action={<Badge tone={t.status === "suspended" ? "coral" : t.status === "trial" ? "blue" : "mint"}>{t.status.toUpperCase()}</Badge>} />
            <p className="mt-4 text-[26px] font-bold text-ink">{daysLeft == null ? "—" : `${daysLeft} days`}</p>
            <p className="text-[11px] text-muted">{t.renews_on ? `Renewal: ${date(t.renews_on + "T12:00:00")}` : "No renewal date"}</p>
            {err && <div className="mt-3"><Notice tone="coral">{err}</Notice></div>}
            <form action={extendLicense.bind(null, id)} className="mt-4 flex items-end gap-2">
              <FormField label="Extend access" name="days" className="flex-1"><Select id="days" name="days" defaultValue="30">{[7, 14, 30, 90, 365].map((d) => <option key={d} value={d}>{d} days</option>)}</Select></FormField>
              <SubmitButton variant="secondary">Extend</SubmitButton>
            </form>
            {t.status === "suspended" ? (
              <form action={setSchoolStatus.bind(null, id, "active")} className="mt-4"><Button className="w-full">Reactivate school</Button></form>
            ) : (
              <details className="mt-4 rounded-12 border border-line p-3">
                <summary className="cursor-pointer text-[12px] font-bold text-coral-ink">Suspend school…</summary>
                <form action={setSchoolStatus.bind(null, id, "suspended")} className="mt-3 grid gap-3">
                  <p className="text-[11px] text-muted">Everyone at this school is signed out and cannot sign in until it is reactivated. Records are kept.</p>
                  <FormField label="Reason" name="reason"><Input id="reason" name="reason" required minLength={5} placeholder="e.g. 3 invoices overdue" /></FormField>
                  <FormField label={`Type “${t.name}” to confirm`} name="confirm"><Input id="confirm" name="confirm" required autoComplete="off" /></FormField>
                  <Button variant="danger">Suspend school</Button>
                </form>
              </details>
            )}
          </Card>
          <Card className="p-6" id="accounts">
            <CardHeader title="Administrator lost access" subtitle="Only when nobody at the school can help. Check who is asking first." />
            <div className="mt-3 empty:hidden"><RecoveryResult back={`/platform/schools/${id}`} sp={sp} name={admins.find((a) => a.id === Number(sp.recovery))?.name} /></div>
            <ul className="mt-3 divide-y divide-line text-[12px]">
              {admins.filter((a) => ["active", "locked"].includes(a.status)).map((a) => <li key={a.id} className="flex flex-col gap-2 py-3"><span className="font-bold text-ink">{a.name}</span><RecoveryForm userId={a.id} name={a.name} back={`/platform/schools/${id}`} /></li>)}
            </ul>
          </Card>
          <Card className="p-6">
            <CardHeader title="Tenant safeguards" />
            <ul className="mt-3 space-y-2 text-[12px]">
              {[["Database isolation independently verified", false], [`MFA enabled for principal`, mfaAll], ["No cross-school links", counts.cross === 0], ["Audit retention active", true], ["Backup independently verified", false]].map(([label, ok]) => (
                <li key={String(label)} className="flex items-center gap-2"><span className={`flex size-5 items-center justify-center rounded-full text-[10px] font-bold ${ok ? "bg-brand text-paper" : "bg-amber-soft text-[#8a5a12]"}`}>{ok ? "✓" : "!"}</span><span className="text-ink">{label}</span></li>
              ))}
            </ul>
            <div className="mt-4"><ButtonLink size="sm" variant="secondary" prefetch={false} href={`/platform/schools/${id}/report`}>Download tenant report</ButtonLink></div>
          </Card>
        </div>
      </div>
    </>
  );
}
