import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Notice } from "@/components/ui/form";
import { Pager } from "@/components/ui/pager";
import { DataTable } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";
import { removeUpload, scanAgain } from "@/lib/actions/uploads";
import { requireSchoolUser } from "@/lib/auth";
import { dateTime } from "@/lib/format";
import { pageParam } from "@/lib/school-filters";
import { UPLOAD_STATES, type UploadStatus } from "@/lib/upload-rules";
import { getStorage } from "@/lib/subscription";
import { listUploads } from "@/lib/uploads";

export const metadata: Metadata = { title: "Upload safety · School Pay" };
const PATH = "/admin/uploads", SIZE = 50;
const KIND = { admission: "Admission document", support: "Support attachment", payment_proof: "Payment proof", import: "Excel import" };
const isStatus = (v: unknown): v is UploadStatus => typeof v === "string" && v in UPLOAD_STATES;

export default async function Uploads({ searchParams }: PageProps<"/admin/uploads">) {
  const user = await requireSchoolUser(["school_admin"]), sp = await searchParams;
  const status = isStatus(sp.status) ? sp.status : undefined, page = pageParam(sp);
  const [rows, storage] = await Promise.all([listUploads(user.schoolId, { status, page, size: SIZE }), getStorage(user.schoolId)]);
  const full = storage.max !== null && storage.used >= storage.max;
  return (
    <>
      <PageHeader title="Upload safety" subtitle="Every document sent to your school is checked for malware before anyone can open it" />
      {sp.again && <div className="mb-4"><Notice>The file is waiting for another scan.</Notice></div>}
      {sp.removed && <div className="mb-4"><Notice>The file was removed. Its record stays here.</Notice></div>}
      {sp.error && <div className="mb-4"><Notice tone="coral">That file has already been dealt with.</Notice></div>}
      {full && <div className="mb-4"><Notice tone="amber">Your plan’s storage of {storage.max} MB is full. Applications and payment proofs still arrive, but staff can’t attach files to support tickets. Remove old files or change the plan.</Notice></div>}
      <Card className="p-6">
        <CardHeader title="Uploads" subtitle="Ask the sender for a new copy when a file was blocked. Blocked and failed files are deleted after 30 days." />
        <div className="mt-4"><Tabs current={status ?? "all"} items={[{ value: "all", label: "All", href: PATH }, ...(Object.keys(UPLOAD_STATES) as UploadStatus[]).map((k) => ({ value: k, label: UPLOAD_STATES[k].label, href: `${PATH}?status=${k}` }))]} /></div>
        <div className="mt-4"><DataTable caption="Uploads" rows={rows} rowKey={(r) => r.id} empty="No uploads here." columns={[
          { key: "f", header: "File", cell: (r) => <><span className="font-bold break-all text-ink">{r.file_name}</span><span className="block text-[11px] text-muted">{KIND[r.kind]} · {Math.max(1, Math.ceil(r.size / 1024))} KB</span></> },
          { key: "w", header: "Sent", cell: (r) => <>{dateTime(r.created_at)}<span className="block text-[11px] text-muted">{r.sender ?? "Public form"}</span></> },
          { key: "s", header: "Scan", cell: (r) => <><Badge tone={UPLOAD_STATES[r.status].tone}>{UPLOAD_STATES[r.status].label}</Badge><span className="mt-1 block text-[11px] text-muted">{r.status === "pending" ? (r.attempts ? `Tried ${r.attempts} time${r.attempts === 1 ? "" : "s"}. ${r.finding}. Next try ${dateTime(r.next_try_at)}` : "Waiting for the first scan") : `${r.finding ? `${r.finding} · ` : ""}${r.scanned_at ? dateTime(r.scanned_at) : ""}`}</span></> },
          { key: "a", header: "Action", cell: (r) => r.removed_at ? <span className="text-[12px] text-muted">{r.kind === "import" && r.status === "clean" ? "Used by the import" : `Removed ${dateTime(r.removed_at)}`}</span> : r.status === "failed" || r.status === "blocked" ? (
            <div className="flex flex-wrap gap-2">
              {r.status === "failed" && <form action={scanAgain.bind(null, r.id)}><Button size="sm" variant="secondary">Scan again</Button></form>}
              <form action={removeUpload.bind(null, r.id)}><ConfirmButton size="sm" variant="secondary" title="Remove this file?" body={`${r.file_name} is deleted and can’t be brought back. Its record stays in the list.`} confirmLabel="Remove file">Remove</ConfirmButton></form>
            </div>) : "—" },
        ]} /></div>
        <Pager page={page} pageSize={SIZE} total={rows[0]?.count ?? 0} params={{ status }} path={PATH} />
      </Card>
    </>
  );
}
