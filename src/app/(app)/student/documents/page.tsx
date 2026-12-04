import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { FamilyPage, SimpleTable } from "@/components/features/family-page";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, date, titleCase, todayISO } from "@/lib/format";
import { familyNotices, resolveChild } from "@/lib/queries/family";
import { STUDENT_QUICK } from "@/lib/queries/student-quick";

export const metadata: Metadata = { title: "Documents & notices · School Pay" };

const CATEGORY: Record<string, string> = { report_card: "Results", id_card: "Identity", character_certificate: "Certificates", leaving_certificate: "Certificates", completion_certificate: "Certificates" };

export default async function StudentDocuments() {
  const user = await requireSchoolUser(["student"]);
  const { child: me } = await resolveChild(user);
  const [docs, invoices, exams, notices] = await Promise.all([
    sql<{ serial_no: string; title: string; kind: string; status: string; issued_at: string }[]>`select serial_no, title, kind, status, issued_at::text from documents where student_id = ${me.id} order by issued_at desc`,
    sql<{ invoice_no: string; period: string; issued_on: string; status: string }[]>`select invoice_no, period, issued_on::text, status from invoices where student_id = ${me.id} and status <> 'cancelled' order by issued_on desc limit 3`,
    sql<{ id: number; name: string; starts_on: string }[]>`select id, name, starts_on::text from exams where school_id = ${user.schoolId} and status = 'published' order by starts_on desc limit 2`,
    familyNotices(user.schoolId, "students", 6),
  ]);
  const cutoff = Date.parse(todayISO()) - 7 * 864e5;
  const week = notices.filter((n) => new Date(n.published_at).getTime() > cutoff);
  type Row = { key: string; title: string; href: string; category: string; at: string; status: ReactNode };
  const rows: Row[] = [
    ...docs.map((d) => ({ key: d.serial_no, title: d.title, href: `/documents/${d.serial_no}`, category: CATEGORY[d.kind] ?? titleCase(d.kind), at: d.issued_at, status: d.status === "issued" ? <Badge tone="mint">Verified</Badge> : <StatusBadge status={d.status} /> })),
    ...exams.map((e) => ({ key: `e${e.id}`, title: `Report card · ${e.name}`, href: `/report-cards/${e.id}/${me.id}`, category: "Results", at: e.starts_on, status: <Badge tone="blue">Available</Badge> })),
    ...invoices.map((i) => ({ key: i.invoice_no, title: `Fee challan · ${i.period}`, href: `/invoices/${i.invoice_no}`, category: "Finance", at: i.issued_on, status: <StatusBadge status={i.status} /> })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  return (
    <>
      <PageHeader title="Documents & notices" subtitle="Official files, school announcements and required responses." />
      <FamilyPage
        stats={[
          { label: "New notices", value: week.length, note: "In the last 7 days", tone: week.length ? "amber" : "brand" },
          { label: "Documents", value: rows.length, note: "All verifiable" },
          { label: "Certificates", value: docs.filter((d) => d.kind.endsWith("certificate")).length, note: "Issued by the school", tone: "blue" },
          { label: "Pinned notices", value: notices.filter((n) => n.pinned).length, note: "Read these first" },
        ]}
        title="Recent documents"
        subtitle="Updated from school records"
        table={<SimpleTable head={["Document", "Category", "Updated", "Status"]} empty="No documents yet." rows={rows.map((r) => [<Link key="t" href={r.href} className="font-bold text-ink hover:text-brand">{r.title}</Link>, r.category, date(r.at.length === 10 ? r.at + "T12:00:00" : r.at), r.status])} />}
        updatesTitle="Important notices"
        updates={notices.slice(0, 3).map((n) => <span key={n.id}>{n.title} <span className="text-[11px] text-muted">· {ago(n.published_at)}</span></span>)}
        quick={STUDENT_QUICK}
      >
        <Card className="p-6">
          <CardHeader title="All notices" />
          <ul className="mt-3 divide-y divide-line">
            {notices.length === 0 && <li className="py-2 text-[13px] text-muted">No notices.</li>}
            {notices.map((n) => <li key={n.id} className="py-3"><p className="text-[13px] font-bold text-ink">{n.pinned && <Badge tone="amber">Pinned</Badge>} {n.title}</p><p className="mt-1 whitespace-pre-line text-[12px] text-muted">{n.body}</p><p className="mt-1 text-[11px] text-muted">{date(n.published_at)}</p></li>)}
          </ul>
        </Card>
      </FamilyPage>
    </>
  );
}
