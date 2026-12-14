import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, dateTime } from "@/lib/format";
import { getSetting } from "@/lib/settings";
import { revokeOtherSessions, revokeSession, runBackup, saveSecurity } from "./actions";
import { SettingsTabs } from "./tabs";
import { ConfirmButton } from "@/components/ui/confirm-button";

export const metadata: Metadata = { title: "Settings & security · School Pay" };
const ERR: Record<string, string> = { school_name: "School name must be 3–120 characters.", timeout: "Choose a session timeout.", mfa: "Choose who must use MFA.", retention: "Choose a retention period.", min_length: "Password length must be 8–32." };

export default async function SettingsPage({ searchParams }: PageProps<"/admin/settings">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const sec = await getSetting(user.schoolId, "security");
  const [school] = await sql<{ name: string }[]>`select name from schools where id = ${user.schoolId}`;
  const [{ candidates }] = await sql<{ candidates: number }[]>`
    select count(*)::int as candidates from students where school_id = ${user.schoolId} and archived_at is not null
      and status <> 'active' and not retention_hold and retention_applied_at is null
      and archived_at <= now() - make_interval(years => ${sec.retentionYears})`;
  const [backup] = await sql<{ created_at: string }[]>`select captured_at::text as created_at from tenant_backups where school_id = ${user.schoolId} and status = 'verified' order by captured_at desc limit 1`;
  const sessions = await sql<{ id: string; name: string; role: string; user_agent: string; ip: string; last_seen_at: string; mine: boolean }[]>`
    select se.id, u.name, u.role::text, se.user_agent, se.ip, se.last_seen_at::text, se.user_id = ${user.id} as mine
    from sessions se join users u on u.id = se.user_id
    where u.school_id = ${user.schoolId} and se.expires_at > now() and se.last_seen_at > now() - make_interval(mins => ${sec.sessionTimeoutMinutes})
    order by se.last_seen_at desc limit 20`;
  const events = await sql<{ action: string; severity: string; created_at: string }[]>`
    select action, severity, created_at::text from audit_log where school_id = ${user.schoolId} and severity <> 'info' order by created_at desc limit 5`;
  const mfa = sec.mfaRequiredRoles.length === 0 ? "off" : sec.mfaRequiredRoles.length === 1 ? "admins" : sec.mfaRequiredRoles.length <= 3 ? "admins_finance" : "all_staff";
  const device = (ua: string) => (/iPhone|Android/.test(ua) ? "Mobile" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Browser");
  return (
    <>
      <PageHeader title="Settings & security" subtitle="School profile, sign-in rules, sessions and backups" />
      <SettingsTabs current="security" />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>Settings saved. New sign-in rules apply from the next sign-in.</Notice></div>}
      {sp.revoked && <div className="mb-4"><Notice>Session{sp.revoked === "1" ? "" : "s"} signed out.</Notice></div>}
      {sp.backup && <div className="mb-4"><Notice>Open Backup and restore to review request status.</Notice></div>}
      <form action={saveSecurity}>
        <BuilderLayout
          summary={[["Last backup", backup ? ago(backup.created_at) : "Never"], ["Active sessions", sessions.length], ["MFA", sec.mfaRequiredRoles.length ? "Required" : "Optional"]]}
          steps={[{ label: "Backup status", done: Boolean(backup) }, { label: "Audit logs", done: true }, { label: "Active sessions", done: true }, { label: "Export settings", done: false }]}
          actions={<><ButtonLink href="/admin/settings/export" prefetch={false} variant="secondary">Export settings</ButtonLink><SubmitButton>Save settings</SubmitButton></>}
        >
          <Card className="p-6">
            <CardHeader title="School & sign-in" subtitle="Applies to every account in this school" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="School name" name="school_name"><Input id="school_name" name="school_name" defaultValue={school.name} required /></FormField>
              <FormField label="Session timeout" name="timeout"><Select id="timeout" name="timeout" defaultValue={String(sec.sessionTimeoutMinutes)}><option value="15">15 minutes</option><option value="30">30 minutes</option><option value="60">1 hour</option><option value="240">4 hours</option></Select></FormField>
              <FormField label="MFA" name="mfa"><Select id="mfa" name="mfa" defaultValue={mfa}><option value="admins">Required for admins</option><option value="admins_finance">Required for admins, finance and HR</option><option value="all_staff">Required for all staff</option><option value="off">Optional (per user)</option></Select></FormField>
              <FormField label="Data retention" name="retention"><Select id="retention" name="retention" defaultValue={String(sec.retentionYears)}><option value="3">3 years after leaving</option><option value="5">5 years after leaving</option><option value="7">7 years after leaving</option><option value="10">10 years after leaving</option></Select></FormField>
              <div className="space-y-2 text-xs">
                <label className="flex items-start gap-2"><input type="checkbox" name="automatic_retention" defaultChecked={sec.automaticRetention} /> Enable scheduled removal of personal fields from eligible archived student profiles</label>
                <p className="text-muted">{candidates} profiles eligible. This permanently clears profile details and account links, while retaining academic and financial history. Place a retention hold on any record that must be kept before enabling.</p>
              </div>
              <FormField label="Minimum password length" name="min_length"><Input id="min_length" name="min_length" type="number" min={8} max={32} defaultValue={sec.passwordMinLength} /></FormField>
            </div>
          </Card>
        </BuilderLayout>
      </form>
      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="p-6" id="sessions">
          <CardHeader title="Active sessions" subtitle={`Signed-in devices, idle sessions end after ${sec.sessionTimeoutMinutes} minutes`} action={<form action={revokeOtherSessions}><ConfirmButton variant="secondary" title="Sign out everyone else?" body="Every other signed-in staff member, parent and student is signed out and has to sign in again." confirmLabel="Sign everyone out">Sign out everyone else</ConfirmButton></form>} />
          <ul className="mt-4 divide-y divide-line">
            {sessions.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-3 text-[12px]">
                <div><p className="font-bold text-ink">{s.name} {s.mine && <Badge tone="blue">This device</Badge>}</p><p className="text-muted">{s.role.replace("_", " ")} · {device(s.user_agent)} · {s.ip || "local"} · active {ago(s.last_seen_at)}</p></div>
                {!s.mine && <form action={revokeSession.bind(null, s.id)}><Button size="sm" variant="secondary">Sign out</Button></form>}
              </li>
            ))}
          </ul>
        </Card>
        <div className="space-y-6">
          <Card className="p-5">
            <CardHeader title="Backups" subtitle={backup ? `Last backup ${dateTime(backup.created_at)}` : "No backup recorded"} />
            <form action={runBackup} className="mt-4"><Button size="sm">Back up now</Button></form>
          </Card>
          <Card className="p-5">
            <CardHeader title="Security events" subtitle="Warnings and critical events" />
            <ul className="mt-3 space-y-2 text-[12px]">{events.map((e, i) => <li key={i} className="flex justify-between gap-2"><span className="font-bold text-ink">{e.action}</span><Badge tone={e.severity === "critical" ? "coral" : "amber"}>{ago(e.created_at)}</Badge></li>)}</ul>
            <ButtonLink href="/reports/audit" variant="secondary" size="sm" className="mt-4">Open audit log</ButtonLink>
          </Card>
        </div>
      </div>
    </>
  );
}
