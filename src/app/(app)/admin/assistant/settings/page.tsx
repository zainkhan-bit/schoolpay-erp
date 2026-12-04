import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { num } from "@/lib/format";
import { getSetting } from "@/lib/settings";
import { saveAiPolicy } from "../actions";

export const metadata: Metadata = { title: "AI settings · School Pay" };

export default async function AiSettingsPage({ searchParams }: PageProps<"/admin/assistant/settings">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const p = await getSetting(user.schoolId, "ai");
  const access = p.allowedRoles.length > 2 ? "all_staff" : p.allowedRoles.includes("accountant") ? "admins_finance" : "admins";
  const data = p.dataAccess ?? (p.allowFinanceData ? "aggregated_finance" : "aggregated");
  const [u] = await sql<{ drafts: number; users: number }[]>`
    select count(*) filter (where action = 'ai.draft_generated')::int as drafts, count(distinct user_id) filter (where action = 'ai.draft_generated')::int as users
    from audit_log where school_id = ${user.schoolId} and created_at > now() - interval '30 days'`;
  return (
    <>
      <PageHeader title="AI settings" subtitle="Who can use the assistant and what data it may read" actions={<ButtonLink href="/admin/assistant" variant="secondary" size="sm">Open assistant</ButtonLink>} />
      {sp.saved && <div className="mb-4"><Notice>AI policy saved. Older conversations past the retention period were removed.</Notice></div>}
      {sp.error && <div className="mb-4"><Notice tone="coral">Choose a valid option for each field.</Notice></div>}
      <form action={saveAiPolicy}>
        <BuilderLayout
          summary={[["Status", p.enabled ? "Enabled" : "Disabled"], ["Drafts (30 days)", num(u.drafts)], ["Users", num(u.users)]]}
          steps={[{ label: "Role permissions", done: true }, { label: "Privacy notice", done: !p.allowStudentData }, { label: "Disable AI", done: !p.enabled }, { label: "Usage audit", done: u.drafts > 0 }]}
          actions={<><ButtonLink href="/admin/assistant" variant="secondary">Cancel</ButtonLink><SubmitButton>Save policy</SubmitButton></>}
        >
          <Card className="p-6">
            <CardHeader title="AI policy" subtitle="Applies to everyone in this school" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Access" name="access"><Select id="access" name="access" defaultValue={access}><option value="admins">School administrators</option><option value="admins_finance">Administrators and accountants</option><option value="all_staff">All staff</option></Select></FormField>
              <FormField label="Data access" name="data"><Select id="data" name="data" defaultValue={data}><option value="aggregated">Aggregated reports only</option><option value="aggregated_finance">Aggregated reports and finance totals</option><option value="none">No school data</option></Select></FormField>
              <FormField label="Retention" name="retention"><Select id="retention" name="retention" defaultValue={String(p.retentionDays)}><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option></Select></FormField>
              <FormField label="Approval" name="approval"><Select id="approval" name="approval" defaultValue={p.approvalRequired ? "required" : "optional"}><option value="required">Required for actions</option><option value="optional">Not required</option></Select></FormField>
              <label className="flex items-center gap-2 text-[13px] font-bold text-ink sm:col-span-2"><input type="checkbox" name="enabled" defaultChecked={p.enabled} /> AI assistant enabled</label>
              <p className="text-[12px] text-muted sm:col-span-2">Privacy notice: the assistant never receives student names, phone numbers or CNICs. Only totals and percentages are shared with the model, and drafts are never sent without a person reviewing them.</p>
            </div>
          </Card>
        </BuilderLayout>
      </form>
    </>
  );
}
