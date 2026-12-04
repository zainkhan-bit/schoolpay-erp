import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { ActionList, RecordList, RecordRow } from "@/components/ui/list";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { requireSchoolUser } from "@/lib/auth";
import { DOC_KINDS } from "@/lib/documents";
import { date, num } from "@/lib/format";
import { getDocumentStats, listDocuments } from "@/lib/queries/documents";
import { approveDocument } from "./actions";

export const metadata: Metadata = { title: "Documents · School Pay" };
const link = "text-[11px] font-bold text-brand hover:underline";

export default async function DocumentsPage({ searchParams }: PageProps<"/admin/documents">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const [k, docs] = await Promise.all([getDocumentStats(user.schoolId), listDocuments(user.schoolId, { limit: 12 })]);
  return (
    <>
      <PageHeader title="Documents" subtitle="Certificates, ID cards and staff letters with public verification" actions={<ButtonLink href="/admin/documents/history" variant="secondary" size="sm">Issuance history</ButtonLink>} />
      {sp.approved && <div className="mb-4"><Notice>Document approved and issued. The family has been notified.</Notice></div>}
      {sp.drafted && <div className="mb-4"><Notice>Saved as a draft. It appears in the queue for principal approval.</Notice></div>}
      <StatGrid>
        <StatCard label="Issued this month" value={num(k.month)} note={`${k.types} document types`} />
        <StatCard label="Awaiting approval" value={num(k.drafts)} note="Principal signature" tone={k.drafts ? "amber" : "blue"} />
        <StatCard label="Verification scans" value={num(k.scans)} note="Public checks" tone="blue" />
        <StatCard label="Revoked" value={num(k.revoked)} note="Shown as revoked when checked" tone="coral" />
      </StatGrid>
      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="p-5">
          <CardHeader title="Document queue" subtitle="Certificates, ID cards and staff letters" action={<Link className={link} href="/admin/documents/history">View all →</Link>} />
          <RecordList>
            {docs.map((d) => (
              <RecordRow
                key={d.id}
                item={DOC_KINDS[d.kind] ?? d.title}
                detail={`${d.holder ?? "—"} · ${d.serial_no} · ${date(d.issued_at)}`}
                status={d.status === "draft" ? <Badge tone="amber">Pending</Badge> : d.status === "revoked" ? <Badge tone="coral">Revoked</Badge> : <Badge>Issued</Badge>}
                action={d.status === "draft"
                  ? <form action={approveDocument.bind(null, d.id)} className="flex justify-end gap-2"><Link className={link} href={`/documents/${d.serial_no}`}>Review</Link><button className={link}>Approve →</button></form>
                  : <Link className={link} href={`/documents/${d.serial_no}`}>{d.status === "revoked" ? "View →" : "Download →"}</Link>}
              />
            ))}
          </RecordList>
        </Card>
        <div className="space-y-6">
          <Card className="p-5">
            <CardHeader title="Template engine" subtitle="School branding enabled" action={<Badge>Active</Badge>} />
            <ul className="mt-3 space-y-2 text-[12px] text-muted"><li>✓ QR / code verification enabled</li><li>✓ Principal signature configured</li><li>✓ Serial numbers per school</li></ul>
          </Card>
          <Card className="p-5">
            <CardHeader title="Create document" />
            <ActionList items={[
              { label: "Student ID card", href: "/admin/documents/id-cards" },
              { label: "Character certificate", href: "/admin/documents/character" },
              { label: "Completion certificate", href: "/admin/documents/certificate" },
              { label: "School leaving certificate", href: "/admin/documents/certificate?kind=leaving_certificate" },
              { label: "Appointment letter", href: "/hr/letters?kind=appointment_letter" },
              { label: "Open template library", href: "/admin/documents/templates" },
            ]} />
          </Card>
        </div>
      </div>
    </>
  );
}
