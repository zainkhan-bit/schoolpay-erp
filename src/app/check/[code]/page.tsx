import type { Metadata } from "next";
import Link from "next/link";
import { PublicShell } from "@/components/shell/public-shell";
import { audit } from "@/lib/auth";
import { withSchool } from "@/lib/db";
import { DOC_KINDS, documentVars, getDocumentByCode } from "@/lib/documents";
import { longDate } from "@/lib/format";
import { limitByIp } from "@/lib/rate-limit";

export const metadata: Metadata = { title: "Certificate verification · School Pay", robots: { index: false } };

/** Public check. Shows only what is printed on the document itself, never contact details. */
export default async function VerifyResult({ params }: PageProps<"/check/[code]">) {
  const code = decodeURIComponent((await params).code).replace(/[^a-z0-9]/gi, "").slice(0, 20);
  // Limit lookups per network so codes cannot be guessed by trying many in a row.
  const allowed = await limitByIp("verify-document", 30, 900);
  const doc = code && allowed ? await getDocumentByCode(code) : undefined;
  const vars = doc ? await withSchool(doc.school_id, () => documentVars(doc)) : null;
  if (doc) await withSchool(doc.school_id, () => audit({ id: null, schoolId: doc.school_id }, "document.verified", "document", doc.id, { result: doc.status }));
  const holder = vars?.student_name ?? vars?.employee_name ?? vars?.candidate_name;
  const ok = doc?.status === "issued";
  return (
    <PublicShell>
      <section className="mx-auto max-w-[620px] px-6 py-16">
        <div className={`rounded-16 border p-8 shadow-card ${!doc ? "border-line bg-paper" : ok ? "border-brand bg-mint" : "border-coral bg-coral-soft"}`}>
          <p className="text-[12px] font-bold tracking-wide uppercase text-muted">Code {code}</p>
          <h1 className="mt-2 text-[26px] font-bold text-ink">{!doc ? "No document found" : ok ? "Valid document" : "This document was revoked"}</h1>
          {!doc && <p className="mt-2 text-[14px] text-muted">{allowed ? "Check the code and try again. Codes are 10 letters and numbers." : "Too many checks from this network. Wait 15 minutes and try again."}</p>}
          {doc && (
            <dl className="mt-6 grid gap-4 text-[14px] sm:grid-cols-2">
              <div><dt className="text-[11px] font-bold text-muted uppercase">Document</dt><dd className="font-bold text-ink">{DOC_KINDS[doc.kind] ?? doc.title}</dd></div>
              <div><dt className="text-[11px] font-bold text-muted uppercase">Issued by</dt><dd className="font-bold text-ink">{doc.school}</dd></div>
              <div><dt className="text-[11px] font-bold text-muted uppercase">Issued to</dt><dd className="font-bold text-ink">{holder ?? "—"}</dd></div>
              <div><dt className="text-[11px] font-bold text-muted uppercase">Issue date</dt><dd className="font-bold text-ink">{longDate(doc.issued_at.slice(0, 10))}</dd></div>
              <div><dt className="text-[11px] font-bold text-muted uppercase">Serial number</dt><dd className="font-bold text-ink">{doc.serial_no}</dd></div>
            </dl>
          )}
        </div>
        <Link href="/check" className="mt-6 inline-block text-[13px] font-bold text-brand hover:underline">Verify another code →</Link>
      </section>
    </PublicShell>
  );
}
