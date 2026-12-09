import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dateTime } from "@/lib/format";
import { SettingsTabs } from "../tabs";

export const metadata: Metadata = { title: "Backup and restore · School Pay" };

export default async function BackupPage() {
  const user = await requireSchoolUser(["school_admin"]);
  const requests = await sql<{ id: number; backup_at: string; reason: string; status: string; created_at: string; by: string | null }[]>`
    select r.id, r.backup_at::text, r.reason, r.status, r.created_at::text, u.name as by from restore_requests r left join users u on u.id = r.requested_by
    where r.school_id = ${user.schoolId} order by r.created_at desc`;
  return (
    <>
      <PageHeader title="Backup and restore" subtitle="Recovery is managed by School Pay support." />
      <SettingsTabs current="backup" />
      <div className="mb-6"><Notice tone="amber">This application cannot verify or create backups or restore school data. Contact School Pay support to check backup availability and request recovery.</Notice></div>
      <Card className="p-6">
        <CardHeader title="Previous restore requests" subtitle="A request does not confirm that a backup exists or that data was restored." />
        <div className="mt-4"><DataTable rows={requests} rowKey={(r) => r.id} empty="No previous restore requests." columns={[
          { key: "c", header: "Requested", cell: (r) => dateTime(r.created_at) },
          { key: "b", header: "Requested date", cell: (r) => dateTime(r.backup_at) },
          { key: "w", header: "By", cell: (r) => r.by ?? "—" },
          { key: "r", header: "Reason", cell: (r) => r.reason },
          { key: "s", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
        ]} /></div>
      </Card>
    </>
  );
}
