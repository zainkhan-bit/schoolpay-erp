import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { CorrectionForm, PromotionActions } from "@/components/features/promotion-forms";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { date, dateTime, num, pkr } from "@/lib/format";
import { canForce, destinationImpact, hasImpact, placementKey, recommended, sectionsIn } from "@/lib/promotion";
import { SOURCE_LABEL } from "@/lib/passing";
import { SETTLED, STATE_LABEL, showPercent } from "@/lib/promotion-core";
import { getCase, yearSummary } from "@/lib/queries/promotions";

export const metadata: Metadata = { title: "Promotion record · School Pay" };
const EVENT: Record<string, string> = {
  evaluated: "Result checked", promoted: "Promoted", forced: "Force promoted", repeat_confirmed: "Repeat confirmed", graduated: "Completed school", flagged: "Flagged for review",
  result_withdrawn: "Result withdrawn", result_updated: "Result updated", kept: "Reviewed and kept", undone: "Promotion taken back", corrected: "Corrected", left: "Left the school", section_moved: "Moved to another section",
};
const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="flex flex-wrap justify-between gap-2 border-b border-line py-2 last:border-0"><dt className="text-muted">{label}</dt><dd className="max-w-[70%] text-right font-bold text-ink">{children}</dd></div>;

export default async function PromotionCasePage({ params }: PageProps<"/admin/promotions/[id]">) {
  const user = await requireSchoolUser(["school_admin"]);
  const id = Number((await params).id);
  const c = Number.isInteger(id) && id > 0 && id < 2 ** 31 ? await getCase(user.schoolId, id) : null;
  if (!c) notFound();
  const settled = SETTLED.includes(c.state);
  const [{ next }, impact] = await Promise.all([yearSummary(user.schoolId, c.from_year_id), destinationImpact(sql, c.to_enrollment_id)]);
  const all = next ? await sectionsIn(sql, user.schoolId, next.id) : [];
  const option = (s: (typeof all)[number]) => ({ id: s.id, label: `${s.class_name}${s.name}`, name: s.name, class_name: s.class_name, grade: s.grade, free: s.capacity - s.taken });
  const from = c.from_grade ?? 0;
  const best = recommended(c, all);
  const hints = { recommended: best && option(best), now: c.to_label, grade: from, outcome: c.outcome, result: c.outcome === "pass" ? `passed${c.percent === null ? "" : ` with ${showPercent(c.percent, c.pass_percent)}`}` : c.outcome === "fail" ? `did not pass${c.percent === null ? "" : ` (${showPercent(c.percent, c.pass_percent)})`}` : "no passing result yet" };
  const highest = all.length > 0 && !all.some((s) => s.grade > from);
  const allowed = ["retry", ...(c.state === "blocked" ? ["place"] : []), ...(c.state === "failed" || c.state === "review" ? ["repeat"] : []), ...(c.state === "final_class" ? ["complete"] : []), ...(canForce(c) && c.student_status === "active" ? ["force"] : [])];
  const records = [impact.attendance && `${num(impact.attendance)} attendance days`, impact.invoices && `${num(impact.invoices)} invoices (${pkr(impact.invoiced)} billed, ${pkr(impact.paid)} paid)`, impact.marks && `${num(impact.marks)} exam marks`, impact.homework && `${num(impact.homework)} homework submissions`].filter(Boolean).join(", ");
  return (
    <>
      <PageHeader title={c.student} subtitle={`${c.admission_no} · ${c.from_label ?? "No class"} in ${c.from_year}`} actions={
        <><ButtonLink href={`/admin/students/${c.student_id}`} variant="secondary" size="sm">Student record</ButtonLink><ButtonLink href={`/admin/promotions?year=${c.from_year_id}`} variant="secondary" size="sm">All promotions</ButtonLink></>
      } />
      {c.flag && <div className="mb-4"><Notice tone="coral"><b>Review needed.</b> {c.flag_reason}. Nothing was moved. Decide under “Change this placement”.</Notice></div>}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <Card className="p-5">
            <CardHeader title="Decision" action={<span className="flex gap-1">{c.forced && <Badge tone="amber">Forced</Badge>}<Badge tone={settled ? "mint" : "amber"}>{STATE_LABEL[c.state]}</Badge></span>} />
            <dl className="mt-3 text-[12px]">
              <Row label="Why">{c.reason}</Row>
              {best && <Row label="Recommended">{best.class_name}{best.name}{c.outcome === "fail" ? " (repeat)" : ""}</Row>}
              <Row label="Next class">{c.to_label ? `${c.to_label}, ${c.to_year}${c.to_status === "upcoming" ? " (place held until the year starts)" : ""}` : "None yet"}</Row>
              <Row label="Class now">{c.class_now ?? "None"} · {c.student_status}</Row>
              {c.overridden_rule && <Row label="Rule overridden">{c.overridden_rule}</Row>}
              {c.decision_reason && <Row label="Reason given">{c.decision_reason}</Row>}
              {c.decided_at && <Row label={c.forced ? "Approved by" : "Decided by"}>{c.decided_by ?? "Automatically, from the result"}, {dateTime(c.decided_at)}</Row>}
            </dl>
          </Card>
          <Card className="p-5">
            <CardHeader title="Final result" subtitle={c.exam ?? "No final exam"} action={c.percent !== null ? <b className="text-[18px] text-ink">{showPercent(c.percent, c.pass_percent)}{c.grade ? ` · ${c.grade}` : ""}</b> : undefined} />
            {c.pass_percent !== null && <p className="mt-2 text-[12px] text-muted">Judged with a passing percentage of <b className="text-ink">{c.pass_percent}%</b>{c.pass_source ? `, ${SOURCE_LABEL[c.pass_source]}` : ""}.</p>}
            {c.hold && <div className="mt-3"><Notice tone="amber">{c.hold.charAt(0).toUpperCase() + c.hold.slice(1)}. <Link href={`/admin/exams/holds?exam=${c.exam_id}`} className="font-bold underline">Manage held results</Link></Notice></div>}
            <div className="mt-3"><DataTable rows={c.marks} rowKey={(m) => m.subject} caption="Final exam marks" empty="No marks recorded." columns={[
              { key: "s", header: "Subject", cell: (m) => m.subject },
              { key: "m", header: "Marks", cell: (m) => m.marks === null ? <span className="text-coral-ink">Missing</span> : `${m.marks} of ${m.max_marks}` },
              { key: "r", header: "Remarks", cell: (m) => <>{m.remarks}{c.failed_subjects.includes(m.subject) && <Badge tone="coral" className="ml-1">Below pass mark</Badge>}</> },
            ]} /></div>
            {c.history.length > 0 && (
              <div className="mt-4"><p className="text-[12px] font-bold text-ink">Marks changed after publishing</p>
                <ul className="mt-1 divide-y divide-line text-[12px] text-muted">{c.history.map((h) => <li key={h.id} className="py-2"><b className="text-ink">{h.subject}</b> {h.old_marks ?? "blank"} of {h.old_max} to {h.new_marks ?? "blank"} of {h.new_max} · {h.by ?? "System"}, {dateTime(h.changed_at)}</li>)}</ul></div>
            )}
          </Card>
          <Card className="p-5">
            <CardHeader title="History" subtitle="Every check and decision is kept" />
            <ol className="mt-3 divide-y divide-line text-[12px]">
              {c.events.map((e) => (
                <li key={e.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="min-w-0 flex-1 text-ink"><b>{EVENT[e.event] ?? e.event}</b>{typeof e.details.to === "string" ? ` · ${e.details.from_class ? `${String(e.details.from_class)} to ` : ""}${e.details.to}` : ""}<span className="block text-muted">{e.reason}</span>{typeof e.details.overridden_rule === "string" && <span className="block text-muted">Rule overridden: {e.details.overridden_rule}</span>}</span>
                  <span className="text-right text-muted">{e.actor ?? "Automatic"}<span className="block">{dateTime(e.created_at)}</span></span>
                </li>
              ))}
            </ol>
          </Card>
          <Card className="p-5">
            <CardHeader title="Classes by year" />
            <ul className="mt-3 divide-y divide-line text-[12px]">{c.enrollments.map((e) => <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span className="text-ink"><b>{e.year}</b> · {e.label ?? "No class"}{e.roll_no ? `, roll ${e.roll_no}` : ""}</span><span className="flex items-center gap-2 text-muted">{e.started_on ? `${date(e.started_on)}${e.ended_on ? ` to ${date(e.ended_on)}` : ""}` : ""}<StatusBadge status={e.status} /></span></li>)}</ul>
          </Card>
        </div>
        <div className="space-y-6">
          {!settled && c.state !== "excluded" && (
            <Card className="p-5">
              <CardHeader title="Decide" subtitle="The result itself is never changed here" />
              <div className="mt-4"><PromotionActions sections={all.filter((s) => s.grade >= from).map(option)} canComplete={highest} only={{ id: c.id, state: STATE_LABEL[c.state], rule: c.reason, hints }} allowed={allowed} /></div>
              {!next && <p className="mt-3 text-[12px] text-muted">The next academic year has not been set up. <Link href="/admin/setup?step=year" className="font-bold text-brand underline">Add it</Link> to choose a class.</p>}
            </Card>
          )}
          {c.state === "excluded" && <Card className="p-5"><CardHeader title="Not included" subtitle="This student left the school. Re-admit them from the student record if that was a mistake." /></Card>}
          {settled && (
            <Card className="p-5">
              <CardHeader title="Change this placement" subtitle="Keep it, take it back, or choose another class or section for this student only" />
              <div className="mt-4"><CorrectionForm caseId={c.id} sections={all.filter((s) => s.grade >= from && (s.id !== c.to_section_id || c.state === "graduated")).map(option)} canUndo={c.to_status === "upcoming"} graduated={c.state === "graduated"} seen={placementKey(c)} hints={hints}
                impact={hasImpact(impact) ? `Since ${date(impact.started_on!)} in ${c.to_label}, this student has ${records}. All of it stays on their record. Fees already billed are not recalculated, so ask accounts to adjust them if the new class has different fees.` : null} /></div>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
