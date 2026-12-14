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
import { verifiedTenantBackups } from "@/lib/tenant-backups";
import { dateTime } from "@/lib/format";
import { runBackup } from "../actions";
import { SettingsTabs } from "../tabs";

export const metadata: Metadata = { title: "Backup and restore · School Pay" };
const ERR: Record<string, string> = { backup_id: "Choose an available backup.", reason: "Explain why the restore is needed (at least 15 characters).", confirm: "Confirm that you are requesting a staging restore.", pending: "A restore request is already waiting for approval." };

export default async function BackupPage({ searchParams }: PageProps<"/admin/settings/backup">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const [backups, backupRequests] = await Promise.all([
    verifiedTenantBackups(user.schoolId),
    sql<{ id: number; requested_at: string; status: string }[]>`select id, requested_at::text, status from tenant_backups
      where school_id = ${user.schoolId} order by id desc limit 20`,
  ]);
  const requests = await sql<{ id: number; backup_at: string; reason: string; status: string; created_at: string; by: string | null }[]>`
    select r.id, r.backup_at::text, r.reason, r.status, r.created_at::text, u.name as by from restore_requests r left join users u on u.id = r.requested_by
    where r.school_id = ${user.schoolId} order by r.created_at desc`;
  return (
    <>
      <PageHeader title="Backup and restore" subtitle="Review authorized data recovery operations. Restore requests run first in a separate staging database." />
      <SettingsTabs current="backup" />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Please check the form."}</Notice></div>}
      {sp.queued && <Notice>{sp.queued === "new" ? "Backup requested. It will appear as available after snapshot verification." : "A backup request is already pending."}</Notice>}
      {sp.requested && <div className="mb-4"><Notice>Restore requested. School Pay support reviews and approves it; you’ll see the status here.</Notice></div>}
      <div className="grid gap-6">
        <Card className="p-6">
          <CardHeader title="Verified backups" subtitle="Snapshots appear here after storage and integrity verification" action={<form action={runBackup}><Button size="sm">Request backup</Button></form>} />
          <div className="mt-4"><DataTable rows={backups} rowKey={(r) => r.id} empty="No verified backups are available." columns={[
            { key: "d", header: "Captured", cell: (r) => dateTime(r.captured_at) },
            { key: "verified", header: "Verified", cell: (r) => dateTime(r.verified_at) },
          ]} /></div>
        </Card>
        <Card className="p-6">
          <CardHeader title="Backup requests" />
          <div className="mt-4"><DataTable rows={backupRequests} rowKey={(r) => r.id} empty="No backup requests." columns={[
            { key: "date", header: "Requested", cell: (r) => dateTime(r.requested_at) },
            { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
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
                <CardHeader title="Request a restore" subtitle="Restore the snapshot into an isolated staging database for verification." />
                <div className="mt-4 grid gap-4">
                  <FormField label="Backup date" name="backup_id"><Select id="backup_id" name="backup_id" required defaultValue=""><option value="" disabled>Select available backup</option>{backups.map((b) => <option key={b.id} value={b.id}>{dateTime(b.captured_at)}</option>)}</Select></FormField>
                  <FormField label="Scope" name="scope"><Input id="scope" value="Current tenant" disabled readOnly /></FormField>
                  <FormField label="Restore reason" name="reason"><Textarea id="reason" name="reason" rows={3} required placeholder="What went wrong, and what needs to be recovered?" /></FormField>
                  <label className="flex items-start gap-2 text-[12px] text-ink"><input type="checkbox" name="confirm" required className="mt-[2px]" /> I am requesting a staging copy of the selected backup.</label>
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
