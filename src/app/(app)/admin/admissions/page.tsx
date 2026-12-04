import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";
import { requireSchoolUser } from "@/lib/auth";
import { date } from "@/lib/format";
import { admissionCounts, listApplications } from "@/lib/queries/admissions";

export const metadata: Metadata = { title: "Admissions · School Pay" };

export default async function AdmissionsPage({ searchParams }: PageProps<"/admin/admissions">) {
  const user = await requireSchoolUser(["school_admin"]);
  const status = String((await searchParams).status ?? "open");
  const [apps, counts] = await Promise.all([listApplications(user.schoolId, status), admissionCounts(user.schoolId)]);
  const c = (s: string) => counts.find((x) => x.status === s)?.n ?? 0;
  const open = c("submitted") + c("under_review");
  return (
    <>
      <PageHeader title="Admissions" subtitle={`${open} applications waiting · online form at /apply`} actions={<ButtonLink href="/apply" variant="secondary" target="_blank">Open online admission form</ButtonLink>} />
      <Card className="p-5">
        <CardHeader title="Application queue" subtitle="Open an application to verify documents and decide" />
        <div className="mt-4">
          <Tabs
            current={status}
            items={[
              { label: "Open", value: "open", href: "/admin/admissions?status=open", count: open },
              { label: "Changes requested", value: "changes_requested", href: "/admin/admissions?status=changes_requested", count: c("changes_requested") },
              { label: "Approved", value: "approved", href: "/admin/admissions?status=approved", count: c("approved") },
              { label: "Rejected", value: "rejected", href: "/admin/admissions?status=rejected", count: c("rejected") },
              { label: "All", value: "all", href: "/admin/admissions?status=all" },
            ]}
          />
        </div>
        <div className="mt-4">
          <DataTable
            rows={apps}
            rowKey={(a) => a.id}
            empty="No applications in this list."
            columns={[
              { key: "ref", header: "Application", cell: (a) => <Link href={`/admin/admissions/${a.ref_no}`} className="font-bold text-brand hover:underline">{a.ref_no}</Link> },
              { key: "student", header: "Applicant", cell: (a) => <span className="font-bold">{a.student_name}</span> },
              { key: "class", header: "Applying for", cell: (a) => `${a.applying_class ?? "—"}${a.applying_section}` },
              { key: "guardian", header: "Guardian", cell: (a) => a.guardian_name },
              { key: "checks", header: "Checks", cell: (a) => <Badge tone={a.checks_done === a.checks_total && a.checks_total ? "mint" : "amber"}>{a.checks_done} / {a.checks_total}</Badge> },
              { key: "source", header: "Source", cell: (a) => (a.source === "online" ? "Online" : "Office") },
              { key: "submitted", header: "Submitted", cell: (a) => date(a.submitted_at) },
              { key: "status", header: "Status", cell: (a) => <StatusBadge status={a.status} /> },
            ]}
          />
        </div>
      </Card>
    </>
  );
}
