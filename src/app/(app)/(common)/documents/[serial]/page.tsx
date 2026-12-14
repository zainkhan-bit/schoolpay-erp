import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { DocumentView } from "@/components/features/document-view";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Notice } from "@/components/ui/form";
import { PrintButton } from "@/components/ui/print-button";
import { canViewStudent } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { getDocumentBySerial } from "@/lib/documents";
import { dateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Document · School Pay" };

export default async function DocumentPage({ params, searchParams }: PageProps<"/documents/[serial]">) {
  const user = await requireUser();
  const sp = await searchParams;
  const doc = await getDocumentBySerial(decodeURIComponent((await params).serial));
  if (!doc || doc.school_id !== user.schoolId) notFound();
  const staff = ["school_admin", "hr_officer"].includes(user.role);
  const own = doc.student_id && ["parent", "student"].includes(user.role) ? await canViewStudent(user, doc.student_id) : false;
  if (!staff && !own) notFound();
  const host = (await headers()).get("host") ?? "localhost:3000";
  return (
    <>
      <div className="no-print">
        <PageHeader
          title={doc.title}
          subtitle={<>Issued {dateTime(doc.issued_at)}{doc.issued_by ? ` by ${doc.issued_by}` : ""} · <Badge tone={doc.status === "issued" ? "mint" : "coral"}>{doc.status}</Badge></>}
          actions={<><PrintButton>Print / save PDF</PrintButton>{staff && <ButtonLink href="/admin/documents/history" variant="secondary" size="sm">Issuance history</ButtonLink>}</>}
        />
        {sp.new && <div className="mb-4"><Notice>Document issued and recorded in the issuance history.</Notice></div>}
      </div>
      <DocumentView doc={doc} verifyUrl={`${host}/check`} />
    </>
  );
}
