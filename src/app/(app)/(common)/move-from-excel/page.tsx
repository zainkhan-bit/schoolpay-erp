import type { Metadata } from "next";
import Link from "next/link";
import { OpenUpload, UploadForm } from "@/components/features/import-client";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, type Tone } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dateTime, pkrExact as pkr } from "@/lib/format";
import { listBatches } from "@/lib/import";
import { UPLOAD_STATES } from "@/lib/upload-rules";
import { listUploads } from "@/lib/uploads";

export const metadata: Metadata = { title: "Move from Excel · School Pay" };
const STATUS: Record<string, { label: string; tone: Tone }> = {
  mapping: { label: "Checking the file", tone: "amber" }, review: { label: "Checking the file", tone: "amber" }, approved: { label: "Approved, not started", tone: "blue" }, importing: { label: "Not finished", tone: "coral" }, done: { label: "Imported", tone: "mint" }, cancelled: { label: "Cancelled", tone: "gray" },
};

export default async function MoveFromExcel({ searchParams }: PageProps<"/move-from-excel">) {
  const sp = await searchParams;
  const user = await requireSchoolUser(["school_admin", "accountant"]);
  const [batches, uploads, [year]] = await Promise.all([listBatches(user.schoolId), listUploads(user.schoolId, { kind: "import", waiting: true, size: 10 }), sql<{ name: string }[]>`select name from academic_years where school_id = ${user.schoolId} and is_current limit 1`]);
  return (
    <>
      <PageHeader title="Move from Excel" subtitle="Bring students, guardians, classes, fees and opening balances into SchoolPay" actions={<ButtonLink href="/move-from-excel/template" prefetch={false} size="sm" variant="secondary">Download the template</ButtonLink>} />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-6">
          {sp.waiting && <Notice tone="amber">Your file was received and is waiting for the malware scan. It appears below as Clean when you can go on.</Notice>}
          {!year && <Notice tone="amber">Set the current academic year first, under Classes and years. Students are enrolled in it when they are imported.</Notice>}
          <Card className="p-6">
            <CardHeader title={user.role === "school_admin" ? "Upload your file" : "Imports waiting for you"} subtitle={user.role === "school_admin" ? "Nothing is added to SchoolPay until an accountant has approved the figures." : "The administrator uploads the file. You compare the balances with your books and approve the cutover."} />
            {user.role === "school_admin" && <div className="mt-4"><UploadForm /></div>}
          </Card>
          {user.role === "school_admin" && uploads.length > 0 && <Card className="p-6">
            <CardHeader title="Malware scan" subtitle="A file can be used once the scan has found it clean. Reload this page to see the latest state." />
            <ul className="mt-3 divide-y divide-line">{uploads.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-[13px]">
                <span className="break-all text-ink">{u.file_name} <Badge tone={UPLOAD_STATES[u.status].tone}>{UPLOAD_STATES[u.status].label}</Badge><span className="block text-[11px] text-muted">{dateTime(u.created_at)}{u.status === "failed" ? " · Ask for another scan under Upload safety" : ""}</span></span>
                {u.status === "clean" && <OpenUpload id={u.id} />}
              </li>))}</ul>
          </Card>}
          <Card className="p-6">
            <CardHeader title="Imports" />
            <div className="mt-3"><DataTable caption="Imports" rows={batches} rowKey={(b) => b.id} empty="No file has been uploaded yet." columns={[
              { key: "f", header: "File", cell: (b) => <><Link href={`/move-from-excel/${b.id}`} className="font-bold break-all text-ink hover:text-brand">{b.file_name}</Link><span className="block text-[11px] text-muted">Batch {b.id} · {b.creator ?? "—"} · {dateTime(b.created_at)}</span></> },
              { key: "s", header: "Status", cell: (b) => <Badge tone={STATUS[b.status].tone}>{STATUS[b.status].label}</Badge> },
              { key: "r", header: "Lines", cell: (b) => `${b.imported} imported${b.open ? `, ${b.open} waiting` : ""}${b.skipped ? `, ${b.skipped} left out` : ""}${b.failed ? `, ${b.failed} failed` : ""}` },
              { key: "b", header: "Opening balances", align: "right", cell: (b) => pkr(b.balances) },
            ]} /></div>
          </Card>
        </div>
        <Card className="h-fit p-6">
          <CardHeader title="How it works" />
          <ol className="mt-3 list-decimal space-y-2 pl-4 text-[13px] text-ink">
            <li>Upload your own list or our template. Excel (.xlsx) and CSV both work.</li><li>Check which column is which, and which section each class belongs to.</li><li>Correct the lines that need it. You can download them as a file.</li><li>An accountant enters the cutover date and the total from your books. It has to agree with the file.</li><li>Start the import. If it stops, open it again and continue.</li>
          </ol>
          <p className="mt-4 text-[12px] text-muted">CSV templates: <Link prefetch={false} className="font-bold text-brand" href="/move-from-excel/template?type=students">students</Link>, <Link prefetch={false} className="font-bold text-brand" href="/move-from-excel/template?type=fees">fees</Link>, <Link prefetch={false} className="font-bold text-brand" href="/move-from-excel/template?type=balances">balances</Link>.</p>
        </Card>
      </div>
    </>
  );
}
