import { DOC_KINDS, documentVars, fillTemplate, getTemplate, type DocRecord } from "@/lib/documents";
import { longDate } from "@/lib/format";

const DEFAULT_BODY: Record<string, string> = {
  leaving_certificate: "This is to certify that {{student_name}} ({{admission_no}}), child of {{guardian_name}}, was a bona fide student of {{school_name}} from {{admitted_on}} and studied up to {{class_name}}. All dues have been cleared.",
  report_card: "Report card issued to {{student_name}} ({{admission_no}}), {{class_name}}, for the academic year {{academic_year}}.",
  other: "{{body}}",
};

/** Printable certificate, letter or ID card for an issued document. */
export async function DocumentView({ doc, verifyUrl }: { doc: DocRecord; verifyUrl: string }) {
  const vars = await documentVars(doc);
  const tpl = await getTemplate(doc.school_id, doc.kind);
  const body = fillTemplate(doc.data?.body_override || tpl?.body || DEFAULT_BODY[doc.kind] || DEFAULT_BODY.other, vars);
  const signatories = doc.data?.signatory ? [doc.data.signatory] : ((tpl?.settings?.signatories as string[] | undefined) ?? ["Principal"]);
  const revoked = doc.status === "revoked";

  if (doc.kind === "id_card") {
    const color = (tpl?.settings?.color as string) ?? "#0d5f59";
    return (
      <div className="mx-auto w-[340px] overflow-hidden rounded-16 border border-line bg-paper shadow-card print:shadow-none">
        <div className="px-5 py-4 text-paper" style={{ background: color }}>
          <p className="text-[15px] font-bold">{doc.school}</p>
          <p className="text-[10px] opacity-80">Student identity card · {String(tpl?.settings?.validity ?? vars.academic_year)}</p>
        </div>
        <div className="flex gap-4 p-5">
          <div className="flex h-24 w-20 shrink-0 items-center justify-center rounded-12 bg-mint text-[22px] font-bold text-brand">{(vars.student_name ?? "?").split(" ").map((w) => w[0]).slice(0, 2).join("")}</div>
          <dl className="space-y-1 text-[11px]">
            <div><dt className="text-muted">Name</dt><dd className="font-bold text-ink">{vars.student_name}</dd></div>
            <div><dt className="text-muted">Admission no.</dt><dd className="font-bold text-ink">{vars.admission_no}</dd></div>
            <div><dt className="text-muted">Class</dt><dd className="font-bold text-ink">{vars.class_name}</dd></div>
            {tpl?.settings?.showBloodGroup !== false && vars.blood_group && <div><dt className="text-muted">Blood group</dt><dd className="font-bold text-ink">{vars.blood_group}</dd></div>}
          </dl>
        </div>
        <div className="flex items-center justify-between border-t border-line px-5 py-3 text-[9px] text-muted">
          <span>Serial {doc.serial_no}{doc.data?.expiry ? ` · Valid to ${doc.data.expiry}` : ""}</span><span>Verify: {doc.verify_code}</span>
        </div>
        {revoked && <p className="bg-coral-soft py-1 text-center text-[11px] font-bold text-[#a23b22]">REVOKED</p>}
      </div>
    );
  }

  const letter = doc.kind === "offer_letter" || doc.kind === "appointment_letter";
  return (
    <article className={`relative mx-auto max-w-[760px] bg-paper p-10 text-ink shadow-card print:shadow-none ${letter ? "rounded-16 border border-line" : "rounded-16 border-[10px] border-double border-brand"}`}>
      {revoked && doc.data?.revoke_reason && <p className="absolute bottom-3 left-10 text-[11px] font-bold text-[#a23b22]">Revoked: {doc.data.revoke_reason}</p>}
      {revoked && <p className="absolute top-6 right-6 rotate-6 rounded-8 border-2 border-[#a23b22] px-3 py-1 text-[14px] font-bold text-[#a23b22]">REVOKED</p>}
      <header className={letter ? "flex items-start justify-between border-b border-line pb-4" : "text-center"}>
        <div>
          <p className="text-[22px] font-bold text-brand">{doc.school}</p>
          <p className="text-[11px] text-muted">{[doc.school_address, doc.school_city, doc.school_phone].filter(Boolean).join(" · ")}</p>
        </div>
        {letter && <p className="text-right text-[11px] text-muted">Ref. {doc.serial_no}<br />{longDate(doc.issued_at.slice(0, 10))}</p>}
      </header>
      {!letter && <h1 className="mt-8 text-center text-[28px] font-bold tracking-wide uppercase">{DOC_KINDS[doc.kind] ?? doc.title}</h1>}
      {letter && <h1 className="mt-6 text-[16px] font-bold">{DOC_KINDS[doc.kind]}</h1>}
      <div className={`mt-6 space-y-3 text-[14px] leading-7 whitespace-pre-line ${letter ? "" : "text-center"}`}>{body}</div>
      {(doc.data?.enrollment_period || doc.data?.conduct || doc.data?.remarks) && (
        <dl className="mx-auto mt-6 grid max-w-[520px] grid-cols-[140px_1fr] gap-y-1 text-[13px]">
          {doc.data.enrollment_period && <><dt className="font-bold text-muted">Enrolment period</dt><dd>{doc.data.enrollment_period}</dd></>}
          {doc.data.conduct && <><dt className="font-bold text-muted">Conduct</dt><dd>{doc.data.conduct}</dd></>}
          {doc.data.remarks && <><dt className="font-bold text-muted">Remarks</dt><dd>{doc.data.remarks}</dd></>}
        </dl>
      )}
      <footer className="mt-14 flex flex-wrap items-end justify-between gap-6">
        <div className="text-[10px] text-muted">
          {!letter && <p>Serial {doc.serial_no} · Issued {longDate(doc.issued_at.slice(0, 10))}</p>}
          <p>Verify at {verifyUrl} · code <b className="text-ink">{doc.verify_code}</b></p>
        </div>
        <div className="flex gap-10">
          {(letter ? [vars.approver || "Principal"] : signatories).map((s) => (
            <div key={s} className="w-36 border-t border-ink pt-1 text-center text-[11px] font-bold">{s}</div>
          ))}
        </div>
      </footer>
    </article>
  );
}
