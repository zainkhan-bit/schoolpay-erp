import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Field, FieldGrid } from "@/components/ui/field";
import { DecisionNote } from "@/components/features/decision-note";
import { Notice } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { UploadLink } from "@/components/features/upload-link";
import type { UploadStatus } from "@/lib/upload-rules";
import { date, dateTime, dayMonth } from "@/lib/format";
import { getApplication } from "@/lib/queries/admissions";
import { approveApplication, rejectApplication, reopenApplication, requestChanges, toggleCheck } from "../actions";

export async function generateMetadata({ params }: PageProps<"/admin/admissions/[ref]">): Promise<Metadata> {
  return { title: `Admission review · ${(await params).ref} · School Pay` };
}

export default async function AdmissionReviewPage({ params, searchParams }: PageProps<"/admin/admissions/[ref]">) {
  const user = await requireSchoolUser(["school_admin"]);
  const { ref } = await params;
  const sp = await searchParams;
  const data = await getApplication(user.schoolId, ref);
  if (!data) notFound();
  const { app, checks, duplicates } = data;
  const sections = await sql<{ name: string; capacity: number; taken: number }[]>`select se.name, se.capacity, (select count(*) from students s where s.section_id = se.id and s.status = 'active')::int as taken
    from sections se join classes c on c.id = se.class_id where c.id = ${app.applying_class_id} and c.school_id = ${user.schoolId} order by se.name`;
  const wanted = sections.find((s) => s.name === app.applying_section);
  const free = sections.filter((s) => s.taken < s.capacity);
  const seats = !sections.length ? "This class has no section yet. The child will be enrolled without one."
    : !free.length ? `Every section of this class is full (${sections.map((s) => `${s.name} ${s.taken}/${s.capacity}`).join(", ")}). Approving will put the class over its capacity.`
    : wanted && !free.includes(wanted) ? `Section ${wanted.name} is full (${wanted.taken}/${wanted.capacity}). The child will be placed in a section with free seats.` : null;
  const files = await sql<{ id: number; name: string; size: number; status: UploadStatus | null; removed: boolean }[]>`select f.id, f.name, f.size, u.status, u.removed_at is not null as removed from application_files f join applications a on a.id = f.application_id left join uploads u on u.id = f.upload_id where a.ref_no = ${ref} and a.school_id = ${user.schoolId} order by f.id`;
  const [invoice] = app.student_id ? await sql<{ invoice_no: string }[]>`select i.invoice_no from applications a join invoices i on i.id = a.initial_invoice_id where a.id = ${app.id} and i.school_id = ${user.schoolId}` : [];
  const done = checks.filter((c) => c.done).length;
  const ready = done === checks.length && checks.length > 0;
  const open = ["submitted", "under_review"].includes(app.status);
  const editable = open || app.status === "changes_requested";
  const classLabel = `${app.applying_class ?? "—"}${app.applying_section}`;
  const processSteps = [
    { step: "Application received", done: true },
    { step: "Documents verified", done: ready },
    { step: "Placement assessed", done: app.placement_score !== null },
    { step: "Principal approval", done: app.status === "approved" },
  ];
  const currentIdx = processSteps.findIndex((p) => !p.done);

  return (
    <>
      <PageHeader title="Admission review" subtitle={`Application ${app.ref_no} · Submitted ${dayMonth(app.submitted_at)}`} />
      <div className="mb-4 flex flex-col gap-2">
        {sp.approved && app.status === "approved" && <Notice>Approved and enrolled. {invoice ? "The first fee invoice is ready." : "The student record is ready."}</Notice>}
        {sp.email === "queued" && <Notice>Guardian email queued.</Notice>}
        {sp.email === "unavailable" && <Notice tone="amber">Guardian email unavailable. Follow up with the guardian directly.</Notice>}
        {sp.error === "checks" && <Notice tone="coral">Complete every verification check before approving.</Notice>}
        {sp.error === "plan_limit" && <Notice tone="coral">Your plan&apos;s student limit is reached. Upgrade the plan in Billing before admitting more students.</Notice>}
        {sp.error === "note" && <Notice tone="coral">Enter a decision reason of at least five characters.</Notice>}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,760fr)_minmax(0,376fr)]">
        <Card className="flex flex-wrap justify-between gap-6 px-[19px] pt-[23px] pb-[19px]">
          <div>
            <p className="text-[25px] font-bold text-ink">{app.student_name}</p>
            <p className="mt-[6px] text-[12px] text-muted">Applying for {classLabel} · Previous school: {app.previous_school || "—"}</p>
            <ul className="mt-6 flex flex-wrap gap-[10px]">
              <li><Badge tone={ready ? "mint" : "amber"}>{ready ? "DOCUMENTS COMPLETE" : `${checks.length - done} CHECKS PENDING`}</Badge></li>
              <li><Badge tone={duplicates.length ? "coral" : "mint"}>{duplicates.length ? "POSSIBLE DUPLICATE" : "DUPLICATE CHECK CLEAR"}</Badge></li>
              {app.source === "online" && <li><Badge tone="blue">ONLINE APPLICATION</Badge></li>}
            </ul>
          </div>
          <div className="w-[222px] pt-[2px]">
            <p className="text-[10px] font-bold text-muted">Guardian</p>
            <p className="mt-[9px] text-[15px] font-bold text-ink">{app.guardian_name}</p>
            <p className="mt-[9px] text-[11px] text-muted">{app.guardian_phone} · {app.guardian_relationship}</p>
          </div>
        </Card>

        <Card className="px-[19px] py-[19px]" aria-live="polite">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Application decision</CardTitle>
            <StatusBadge status={app.status} />
          </div>
          {open && (
            <>
              <p className="mt-2 text-[11px] text-muted">{ready ? "All mandatory checks are complete." : "Complete the verification checklist before approving."}</p>
              {!ready && <ul className="mt-2 list-disc pl-5 text-xs">{checks.filter((check) => !check.done).map((check) => <li key={check.id}>{check.label}</li>)}</ul>}
              <details className="mt-3 text-xs">
                <summary className="cursor-pointer font-bold">Approval email preview</summary>
                <p className="mt-2">{app.guardian_email ? `To ${app.guardian_email}` : "No guardian email on file"}</p>
                <p>Dear {app.guardian_name}, {app.student_name}&apos;s admission has been approved. The school office will share the fee voucher and parent portal sign-in with you.</p>
              </details>
              {seats && <div className="mt-3"><Notice tone="amber">{seats}</Notice></div>}
              {duplicates.length > 0 && <div className="mt-3 text-xs"><p className="font-bold">Already on record with this name:</p><ul className="mt-1 list-disc pl-5">{duplicates.map((d) => <li key={d.id}><Link className="font-bold text-brand underline" href={`/admin/students/${d.id}`}>{d.full_name} · {d.admission_no}</Link> ({d.status})</li>)}</ul></div>}
              <div className="mt-4">
                <form action={approveApplication.bind(null, app.ref_no)}>
                  <Button className="w-full" disabled={!ready}>Approve &amp; enroll</Button>
                </form>
              </div>
              <DecisionNote action={requestChanges.bind(null, ref)} label="Request changes" recipient={app.guardian_email} subject={`Changes needed on your application (${ref})`}
                message={`Dear ${app.guardian_name}, the school needs a few changes to ${app.student_name}'s application: `} />
              <DecisionNote action={rejectApplication.bind(null, ref)} label="Reject application" recipient={app.guardian_email} subject={`Admission decision (${ref})`}
                message={`Dear ${app.guardian_name}, we are sorry, ${app.student_name}'s application was not accepted this time. Note from the school: `} danger />
            </>
          )}
          {app.status === "approved" && (
            <div className="mt-3 rounded-12 bg-mint px-4 py-3">
              <p className="text-[12px] font-bold text-brand">{app.student_name} is enrolled.</p>
              {invoice && <Link href={`/invoices/${invoice.invoice_no}`} className="mr-3 text-xs font-bold text-brand underline">Open first fee invoice</Link>}
              {app.student_id && <Link href={`/admin/students/${app.student_id}`} className="mt-1 inline-block text-[11px] font-bold text-brand underline">Open student profile</Link>}
              {app.student_id && <Link href={`/admin/students/${app.student_id}#accounts`} className="mt-1 ml-3 inline-block text-[11px] font-bold text-brand underline">Create the parent login</Link>}
            </div>
          )}
          {(app.status === "changes_requested" || app.status === "rejected") && (
            <div className="mt-3 rounded-12 bg-amber-soft px-4 py-3">
              <p className="text-[12px] font-bold text-ink">{app.status === "rejected" ? "Rejected" : "Waiting on the guardian"}</p>
              {app.decision_note && <p className="mt-1 text-[11px] text-ink">“{app.decision_note}”</p>}
              <form action={reopenApplication.bind(null, app.ref_no)} className="mt-2">
                <button className="text-[11px] font-bold text-brand underline">Reopen review</button>
              </form>
            </div>
          )}
        </Card>

        <Card className="px-[19px] pt-[17px] pb-8">
          <CardTitle>Student information</CardTitle>
          <div className="mt-[18px] max-w-[590px]">
            <FieldGrid>
              <Field label="Full name" value={app.student_name} />
              <Field label="Date of birth" value={date(app.date_of_birth).replace(/(\d+) (\w+) (\d+)/, "$1 $2 $3")} />
              <Field label="Applying for" value={classLabel} />
              <Field label="Previous school" value={app.previous_school} />
            </FieldGrid>
          </div>
          <CardTitle className="mt-[34px]">Guardian information</CardTitle>
          <div className="mt-[18px] max-w-[590px]">
            <FieldGrid>
              <Field label="Guardian" value={app.guardian_name} />
              <Field label="Relationship" value={app.guardian_relationship} />
              <Field label="Phone" value={app.guardian_phone} />
              <Field label="Email" value={app.guardian_email} />
            </FieldGrid>
          </div>
          <CardTitle className="mt-[36px]">Assessment notes</CardTitle>
          <p className="mt-4 max-w-[690px] text-[12px] text-muted">{app.notes || "No notes yet."}{app.needs_transport ? " Transport requested." : ""}</p>
          <ul className="mt-7 flex flex-wrap gap-3">
            {app.placement_score !== null && <li><Badge tone="blue">Placement {app.placement_score}%</Badge></li>}
            {app.interview_passed !== null && <li><Badge tone={app.interview_passed ? "mint" : "coral"}>{app.interview_passed ? "Interview passed" : "Interview not passed"}</Badge></li>}
          </ul>
          <CardTitle className="mt-[30px]">Uploaded documents</CardTitle>
          {files.length === 0 ? <p className="mt-3 text-[12px] text-muted">No documents were uploaded with this application.</p> : (
            <ul className="mt-3 space-y-2 text-[12px]">
              {files.map((f) => <li key={f.id}><UploadLink href={`/admin/admissions/${ref}/files/${f.id}`} name={f.name} status={f.status} removed={f.removed} /> <span className="text-muted">· {Math.ceil(f.size / 1024)} KB</span></li>)}
            </ul>
          )}
        </Card>

        <Card className="px-[19px] pt-[17px] pb-[19px]">
          <CardTitle>Verification checklist</CardTitle>
          <p className="mt-[6px] text-[11px] text-muted">{done} of {checks.length} checks complete{editable ? " · click to toggle" : ""}</p>
          <ul className="mt-4">
            {checks.map((check) => (
              <li key={check.id} className="border-b border-line">
                <form action={toggleCheck.bind(null, app.ref_no)}>
                  <input type="hidden" name="check_id" value={check.id} />
                  <button disabled={!editable} className="flex h-[58px] w-full items-center gap-[14px] text-left disabled:cursor-default" aria-pressed={check.done}>
                    <span aria-hidden className={`flex size-7 shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${check.done ? "bg-mint text-brand" : "border border-line bg-canvas text-muted"}`}>
                      {check.done ? "✓" : ""}
                    </span>
                    <span className="text-[12px] font-bold text-ink">{check.label} · {check.result}</span>
                  </button>
                </form>
              </li>
            ))}
          </ul>
          <p className="mt-8 text-[10px] font-bold text-muted">PROCESS</p>
          <ol className="mt-4 flex flex-col gap-[21px]">
            {processSteps.map((p, i) => (
              <li key={p.step} aria-current={i === currentIdx ? "step" : undefined} className={`text-[12px] font-bold whitespace-pre ${i === currentIdx ? "text-brand" : p.done ? "text-ink" : "text-muted"}`}>
                {`${i + 1}  ${p.step}`}
              </li>
            ))}
          </ol>
          {app.reviewed_by_name && (
            <div className="mt-[30px] rounded-16 border border-line bg-paper px-[13px] py-[11px] shadow-card">
              <p className="text-[11px] font-bold text-ink">Reviewed by {app.reviewed_by_name}</p>
              <p className="mt-[9px] text-[10px] text-muted">{dateTime(app.reviewed_at)}</p>
            </div>
          )}
        </Card>
      </div>
      <div className="mt-4"><ButtonLink href="/admin/admissions" variant="secondary">← Back to queue</ButtonLink></div>
    </>
  );
}
