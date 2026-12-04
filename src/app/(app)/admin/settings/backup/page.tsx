import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { SubmitButton } from "@/components/ui/submit";
import { requestRestore } from "@/lib/actions/school";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dateTime, num } from "@/lib/format";
import { runBackup } from "../actions";
import { SettingsTabs } from "../tabs";

export const metadata: Metadata = { title: "Backup and restore · School Pay" };
const ERR: Record<string, string> = { backup_at: "Choose an available backup.", reason: "Explain why the restore is needed (at least 15 characters).", confirm: "Confirm that you understand the restore replaces current data.", pending: "A restore request is already waiting for approval." };

export default async function BackupPage({ searchParams }: PageProps<"/admin/settings/backup">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const backups = await sql<{ created_at: string; records: number; by: string | null }[]>`
    select a.created_at::text, coalesce((a.details->>'records')::int, 0) as records, u.name as by from audit_log a left join users u on u.id = a.user_id
    where a.school_id = ${user.schoolId} and a.action = 'tenant.backup' order by a.created_at desc limit 20`;
  const requests = await sql<{ id: number; backup_at: string; reason: string; status: string; created_at: string; by: string | null }[]>`
    select r.id, r.backup_at::text, r.reason, r.status, r.created_at::text, u.name as by from restore_requests r left join users u on u.id = r.requested_by
    where r.school_id = ${user.schoolId} order by r.created_at desc`;
  return (
    <>
      <PageHeader title="Backup and restore" subtitle="Review authorized data recovery operations. Restores only ever touch this school’s data." />
      <SettingsTabs current="backup" />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Please check the form."}</Notice></div>}
      {sp.requested && <div className="mb-4"><Notice>Restore requested. School Pay support reviews and approves it; you’ll see the status here.</Notice></div>}
      <div className="grid gap-6">
        <Card className="p-6">
          <CardHeader title="Available backups" subtitle="Nightly backups plus any you run manually" action={<form action={runBackup}><Button size="sm">Run backup now</Button></form>} />
          <div className="mt-4"><DataTable rows={backups} rowKey={(r) => r.created_at} empty="No backups yet. Run the first one now." columns={[
            { key: "d", header: "Backup date", cell: (r) => dateTime(r.created_at) },
            { key: "r", header: "Records", align: "right", cell: (r) => num(r.records) },
            { key: "b", header: "Started by", cell: (r) => r.by ?? "Scheduled" },
            { key: "s", header: "Scope", cell: () => "Current school only" },
          ]} /></div>
        </Card>
        {backups.length > 0 && (
          <form action={requestRestore}>
            <BuilderLayout
              summary={[["Scope", "Current tenant"], ["Approval", "School Pay support"], ["Open requests", requests.filter((r) => r.status === "pending").length]]}
              steps={[{ label: "Choose backup", done: false }, { label: "Give a reason", done: false }, { label: "Support approval", done: false }, { label: "Audit history", done: true }]}
              actions={<SubmitButton variant="danger">Request restore</SubmitButton>}
            >
              <Card className="p-6">
                <CardHeader title="Request a restore" subtitle="Restoring replaces current records with the backup. Never exposes other schools’ data." />
                <div className="mt-4 grid gap-4">
                  <FormField label="Backup date" name="backup_at"><Select id="backup_at" name="backup_at" required defaultValue=""><option value="" disabled>Select available backup</option>{backups.map((b) => <option key={b.created_at} value={b.created_at}>{dateTime(b.created_at)} · {num(b.records)} records</option>)}</Select></FormField>
                  <FormField label="Scope" name="scope"><Input id="scope" value="Current tenant" disabled readOnly /></FormField>
                  <FormField label="Restore reason" name="reason"><Textarea id="reason" name="reason" rows={3} required placeholder="What went wrong, and what needs to be recovered?" /></FormField>
                  <label className="flex items-start gap-2 text-[12px] text-ink"><input type="checkbox" name="confirm" required className="mt-[2px]" /> I understand that changes made after the backup will be lost.</label>
                </div>
              </Card>
            </BuilderLayout>
          </form>
        )}
        <Card className="p-6">
          <CardHeader title="Restore history" />
          <div className="mt-4"><DataTable rows={requests} rowKey={(r) => r.id} empty="No restore requests." columns={[
            { key: "c", header: "Requested", cell: (r) => dateTime(r.created_at) },
            { key: "b", header: "Backup", cell: (r) => dateTime(r.backup_at) },
            { key: "w", header: "By", cell: (r) => r.by ?? "—" },
            { key: "r", header: "Reason", cell: (r) => r.reason },
            { key: "s", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
          ]} /></div>
        </Card>
      </div>
    </>
  );
}
