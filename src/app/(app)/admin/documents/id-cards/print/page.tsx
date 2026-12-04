import type { Metadata } from "next";
import { headers } from "next/headers";
import { DocumentView } from "@/components/features/document-view";
import { PageHeader } from "@/components/shell/page-header";
import { PrintButton } from "@/components/ui/print-button";
import { requireSchoolUser } from "@/lib/auth";
import { getDocumentBySerial } from "@/lib/documents";

export const metadata: Metadata = { title: "Print ID cards · School Pay" };

export default async function PrintCards({ searchParams }: PageProps<"/admin/documents/id-cards/print">) {
  const user = await requireSchoolUser(["school_admin"]);
  const serials = String((await searchParams).serials ?? "").split(",").filter(Boolean).slice(0, 80);
  const docs = (await Promise.all(serials.map(getDocumentBySerial))).filter((d) => d && d.school_id === user.schoolId && d.kind === "id_card");
  const host = (await headers()).get("host") ?? "";
  return (
    <>
      <PageHeader title={`${docs.length} ID cards generated`} subtitle="Print on A4: cards are laid out two per row" actions={<PrintButton>Print cards</PrintButton>} />
      <div className="grid gap-6 md:grid-cols-2 print:grid-cols-2">{docs.map((d) => <div key={d!.id} className="break-inside-avoid"><DocumentView doc={d!} verifyUrl={`${host}/check`} /></div>)}</div>
    </>
  );
}
