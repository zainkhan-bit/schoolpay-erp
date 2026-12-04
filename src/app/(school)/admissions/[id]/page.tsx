import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { PageHeader } from "@/components/shell/page-header";
import { getApplication, listApplications } from "@/lib/data/admissions";
import { DecisionPanel } from "./decision-panel";

export function generateStaticParams() {
  return listApplications().map((a) => ({ id: a.id }));
}

export async function generateMetadata({
  params,
}: PageProps<"/admissions/[id]">): Promise<Metadata> {
  const { id } = await params;
  return { title: `Admission review · ${id} · School Pay ERP` };
}

export default async function AdmissionReviewPage({ params }: PageProps<"/admissions/[id]">) {
  const { id } = await params;
  const app = getApplication(id);
  if (!app) notFound();

  const completed = app.checks.filter((c) => c.done).length;
  const allChecksDone = completed === app.checks.length;

  return (
    <>
      <PageHeader
        breadcrumb="Administration / Main campus"
        title="Admission review"
        subtitle={`Application ${app.id} · Submitted ${app.submittedOn}`}
        role="School administrator"
      />

      <div className="mt-[25px] grid gap-4 lg:grid-cols-[minmax(0,760fr)_minmax(0,376fr)]">
        {/* Applicant summary */}
        <Card className="flex flex-wrap justify-between gap-6 px-[19px] pt-[23px] pb-[19px]">
          <div>
            <p className="text-[25px] font-bold text-ink">{app.student.fullName}</p>
            <p className="mt-[6px] text-[12px] text-muted">
              Applying for {app.student.applyingFor} · Previous school:{" "}
              {app.student.previousSchoolShort}
            </p>
            <ul className="mt-6 flex flex-wrap gap-[10px]">
              {app.flags.map((flag) => (
                <li key={flag}>
                  <Badge>{flag.toUpperCase()}</Badge>
                </li>
              ))}
            </ul>
          </div>
          <div className="w-[222px] pt-[2px]">
            <p className="text-[10px] font-bold text-muted">Guardian</p>
            <p className="mt-[9px] text-[15px] font-bold text-ink">{app.guardian.name}</p>
            <p className="mt-[9px] text-[11px] text-muted">
              {app.guardian.phone} · {app.guardian.relationship}
            </p>
          </div>
        </Card>

        <DecisionPanel
          applicationId={app.id}
          studentName={app.student.fullName}
          initialStatus={app.status}
          ready={allChecksDone}
        />

        {/* Application details */}
        <Card className="px-[19px] pt-[17px] pb-8">
          <CardTitle>Student information</CardTitle>
          <dl className="mt-[18px] grid max-w-[590px] gap-4 sm:grid-cols-2 sm:gap-x-[18px]">
            <Field label="Full name" value={app.student.fullName} />
            <Field label="Date of birth" value={app.student.dateOfBirth} />
            <Field label="Applying for" value={app.student.applyingFor} />
            <Field label="Previous school" value={app.student.previousSchool} />
          </dl>

          <CardTitle className="mt-[34px]">Guardian information</CardTitle>
          <dl className="mt-[18px] grid max-w-[590px] gap-4 sm:grid-cols-2 sm:gap-x-[18px]">
            <Field label="Guardian" value={app.guardian.name} />
            <Field label="Relationship" value={app.guardian.relationship} />
            <Field label="Phone" value={app.guardian.phone} />
            <Field label="Email" value={app.guardian.email} />
          </dl>

          <CardTitle className="mt-[36px]">Assessment notes</CardTitle>
          <p className="mt-4 max-w-[690px] text-[12px] text-muted">{app.assessment.notes}</p>
          <ul className="mt-7 flex flex-wrap gap-3">
            <li>
              <Badge tone="blue">Placement {app.assessment.placementScore}%</Badge>
            </li>
            {app.assessment.interviewPassed && (
              <li>
                <Badge>Interview passed</Badge>
              </li>
            )}
          </ul>
        </Card>

        {/* Verification checklist */}
        <Card className="px-[19px] pt-[17px] pb-[19px]">
          <CardTitle>Verification checklist</CardTitle>
          <p className="mt-[6px] text-[11px] text-muted">
            {completed} of {app.checks.length} checks complete
          </p>
          <ul className="mt-6">
            {app.checks.map((check) => (
              <li
                key={check.label}
                className="flex h-[58px] items-center gap-[14px] border-b border-line"
              >
                <span
                  aria-hidden
                  className={`flex size-7 shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${
                    check.done ? "bg-mint text-brand" : "bg-canvas text-muted"
                  }`}
                >
                  {check.done ? "✓" : "•"}
                </span>
                <span className="text-[12px] font-bold text-ink">
                  {check.label} · {check.result}
                  <span className="sr-only">{check.done ? " (done)" : " (pending)"}</span>
                </span>
              </li>
            ))}
          </ul>

          <p className="mt-10 text-[10px] font-bold text-muted">PROCESS</p>
          <ol className="mt-4 flex flex-col gap-[21px]">
            {app.process.map((p, i) => {
              const current = !p.done && app.process.slice(0, i).every((prev) => prev.done);
              return (
                <li
                  key={p.step}
                  aria-current={current ? "step" : undefined}
                  className={`text-[12px] font-bold whitespace-pre ${current ? "text-brand" : "text-ink"}`}
                >
                  {`${i + 1}  ${p.step}`}
                </li>
              );
            })}
          </ol>

          {app.lastReview && (
            <div className="mt-[34px] rounded-16 border border-line bg-paper px-[13px] py-[11px] shadow-card">
              <p className="text-[11px] font-bold text-ink">Reviewed by {app.lastReview.by}</p>
              <p className="mt-[9px] text-[10px] text-muted">{app.lastReview.at}</p>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
