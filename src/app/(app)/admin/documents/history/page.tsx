import type { Metadata } from "next";
import Link from "next/link";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { DOC_KINDS } from "@/lib/documents";
import { dateTime } from "@/lib/format";
import { listDocuments } from "@/lib/queries/documents";
import { revokeDocument } from "../actions";

export const metadata: Metadata = { title: "Document issuance history · School Pay" };
const str = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : undefined);

export default async function IssuanceHistory({ searchParams }: PageProps<"/admin/documents/history">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const f = { q: str(sp.q), kind: str(sp.kind), status: str(sp.status), from: str(sp.from), to: str(sp.to) };
  const rows = await listDocuments(user.schoolId, f);
  const params = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]);
  const here = `/admin/documents/history?${params}`;
  const revoking = Number(str(sp.revoke));
  return (
    <>
      <PageHeader title="Document issuance history" subtitle="Every certificate, card and letter issued, with verification and revocation" />
      {sp.revoked && <div className="mb-4"><Notice>Document revoked. Verification now shows it as revoked.</Notice></div>}
      {sp.error && <div className="mb-4"><Notice tone="coral">Give a reason (at least a few words) to revoke a document.</Notice></div>}
      <form action="/admin/documents/history">
        <BuilderLayout
          summary={[["Results", rows.length], ["Issued", rows.filter((r) => r.status === "issued").length], ["Drafts", rows.filter((r) => r.status === "draft").length], ["Revoked", rows.filter((r) => r.status === "revoked").length]]}
          steps={[{ label: "Verify authenticity", done: true }, { label: "Download copy", done: true }, { label: "Revoke with reason", done: true }, { label: "Audit log", done: true }]}
          actions={<><ButtonLink href="/admin/documents/history" variant="secondary">Clear</ButtonLink><Button type="submit" variant="secondary">Filter</Button><ButtonLink href={`/admin/documents/history/export?${params}`}>Export register</ButtonLink></>}
          preview={
            <Card className="p-5">
              <CardHeader title="Register" subtitle={`${rows.length} documents`} />
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-[12px]">
                  <thead><tr className="bg-canvas text-[10px] font-bold text-muted uppercase"><th className="rounded-l-12 px-4 py-[10px]">Document</th><th>Issued to</th><th>Issued</th><th>Status</th><th className="rounded-r-12 px-4 text-right">Action</th></tr></thead>
                  <tbody>
                    {rows.map((d) => (
                      <tr key={d.id} className="border-b border-line align-top last:border-0">
                        <td className="px-4 py-3"><Link href={`/documents/${d.serial_no}`} className="font-bold text-ink hover:text-brand">{DOC_KINDS[d.kind]}</Link><br /><span className="text-muted">{d.serial_no} · code {d.verify_code}</span></td>
                        <td className="py-3">{d.holder ?? "—"}<br /><span className="text-muted">{d.ref}</span></td>
                        <td className="py-3 text-muted">{dateTime(d.issued_at)}<br />{d.issued_by}</td>
                        <td className="py-3">{d.status === "issued" ? <Badge>Issued</Badge> : d.status === "draft" ? <Badge tone="amber">Draft</Badge> : <Badge tone="coral">Revoked</Badge>}{d.revoke_reason && <p className="mt-1 max-w-40 text-[10px] text-muted">{d.revoke_reason}</p>}</td>
                        <td className="px-4 py-3 text-right">
                          <Link href={`/check/${d.verify_code}`} className="text-[11px] font-bold text-brand hover:underline">Verify</Link>
                          {d.status !== "revoked" && (revoking === d.id ? (
                            <span className="mt-2 block" />
                          ) : <> · <Link href={`${here}&revoke=${d.id}`} className="text-[11px] font-bold text-[#a23b22] hover:underline">Revoke</Link></>)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          }
        >
          <Card className="p-6">
            <CardHeader title="Search" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <FormField label="Student or serial number" name="q"><Input id="q" name="q" defaultValue={f.q} /></FormField>
              <FormField label="Document type" name="kind"><Select id="kind" name="kind" defaultValue={f.kind ?? ""}><option value="">All documents</option>{Object.entries(DOC_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></FormField>
              <FormField label="From" name="from"><Input id="from" name="from" type="date" defaultValue={f.from} /></FormField>
              <FormField label="To" name="to"><Input id="to" name="to" type="date" defaultValue={f.to} /></FormField>
              <FormField label="Status" name="status"><Select id="status" name="status" defaultValue={f.status ?? ""}><option value="">Any</option><option value="issued">Issued</option><option value="draft">Draft</option><option value="revoked">Revoked</option></Select></FormField>
            </div>
          </Card>
        </BuilderLayout>
      </form>
      {revoking > 0 && (
        <Card className="mt-6 border-coral p-5">
          <CardHeader title="Revoke document" subtitle="The holder's copy will show as revoked when checked. This is recorded in the audit log." />
          <form action={revokeDocument.bind(null, revoking)} className="mt-4 flex flex-wrap items-end gap-3">
            <input type="hidden" name="back" value={here} />
            <FormField label="Reason" name="reason" className="min-w-72 flex-1"><Input id="reason" name="reason" placeholder="Issued with wrong class" required /></FormField>
            <Button variant="danger">Revoke</Button>
            <ButtonLink href={here} variant="secondary">Cancel</ButtonLink>
          </form>
        </Card>
      )}
    </>
  );
}
