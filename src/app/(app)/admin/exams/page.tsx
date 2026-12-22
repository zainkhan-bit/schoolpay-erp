import type { Metadata } from "next";
import Link from "next/link";
import { Threshold } from "@/components/features/threshold";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Textarea } from "@/components/ui/form";
import { ActionList, RecordList, RecordRow } from "@/components/ui/list";
import { Ring } from "@/components/ui/ring";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { Tabs } from "@/components/ui/tabs";
import { requireSchoolUser } from "@/lib/auth";
import { date, num } from "@/lib/format";
import { getResultPreparation, getScale, listExams } from "@/lib/queries/exams";
import { examPolicy, lacksThreshold, policyKey, previewExam, SUBJECT_RULE_LABEL } from "@/lib/passing";
import { createExam, publishExam, remindTeachers, setExamStatus, setFinalExam, unpublishExam } from "./actions";

export const metadata: Metadata = { title: "Exams & results · School Pay" };
const link = "text-[11px] font-bold text-brand hover:underline";

export default async function ExamsPage({ searchParams }: PageProps<"/admin/exams">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const exams = await listExams(user.schoolId);
  const exam = exams.find((e) => e.id === Number(sp.exam)) ?? exams.find((e) => e.status === "marking") ?? exams[0];
  const prep = exam ? await getResultPreparation(exam.id, user.schoolId) : [];
  const policy = exam ? await examPolicy(user.schoolId, exam) : null;
  const preview = exam && policy ? await previewExam(user.schoolId, exam, await getScale(user.schoolId), policy) : null;
  const unrecorded = exams.filter(lacksThreshold);
  const total = prep.reduce((a, r) => a + r.students, 0);
  const entered = prep.reduce((a, r) => a + r.entered, 0);
  const invalid = prep.reduce((a, r) => a + r.invalid, 0);
  const pctEntered = total ? (entered / total) * 100 : 0;
  const filter = typeof sp.show === "string" ? sp.show : "all";
  const rows = prep
    .map((r) => ({ ...r, state: r.invalid ? "alert" : r.entered < r.students ? "pending" : "ready" }))
    .filter((r) => filter === "all" || r.state === filter)
    .sort((a, b) => (a.state === b.state ? a.grade_level - b.grade_level : a.state === "alert" ? -1 : b.state === "alert" ? 1 : a.state === "pending" ? -1 : 1));
  const base = `/admin/exams?exam=${exam?.id}`;
  const errors: Record<string, string> = {
    invalid: "Some marks are above the maximum. Fix them before publishing.",
    missing: `${sp.n} marks are still missing. Tick “Publish with missing marks” to go ahead anyway.`,
    exam: "Check the exam name, term and dates.",
    final: "This academic year already has a final exam. Create the exam without that box, or change the final exam from its own page.",
    reason: "Give a reason of at least 10 characters for withdrawing this exam. It is kept in the audit log.",
    noyear: "This exam’s dates are outside every academic year, so it can’t decide promotion. Check the dates or add the year first.",
    nopolicy: "No passing percentage is set for this academic year. Set it under Configure grading before publishing the final exam.",
    policychanged: "The passing rule was changed after you opened this page. Check the new preview, then publish.",
    finalused: "Students have already been promoted, kept back or graduated on the current final exam’s result, so the final exam can’t be changed.",
  };

  return (
    <>
      <PageHeader title="Exams & results" subtitle={exam ? `${exam.name} · ${exam.term} · ${date(exam.starts_on)} – ${date(exam.ends_on)}` : "No exams yet"} actions={<ButtonLink href={`/admin/exams/date-sheet?exam=${exam?.id ?? ""}`} variant="secondary" size="sm">Date sheet</ButtonLink>} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{errors[sp.error] ?? "Something went wrong."}</Notice></div>}
      {sp.published && <div className="mb-4"><Notice>Results published. Parents and students have been notified.</Notice></div>}
      {sp.promo && <div className="mb-4"><Notice>Promotion has been worked out from this result. <Link href={`/admin/promotions?year=${exam?.year_id}`} className="font-bold underline">See who was promoted and who needs attention</Link></Notice></div>}
      {typeof sp.promofail === "string" && <div className="mb-4"><Notice tone="coral">Promotion could not be worked out for {sp.promofail}. Nothing was changed there. <Link href={`/admin/promotions?year=${exam?.year_id}`} className="font-bold underline">Open Promotions to try again</Link></Notice></div>}
      {sp.final && <div className="mb-4"><Notice>{sp.final === "on" ? "This is now the final exam. Publishing it decides promotion." : "This exam no longer decides promotion."}</Notice></div>}
      {sp.created && <div className="mb-4"><Notice>Exam created with blank mark sheets for every class.</Notice></div>}
      {sp.reminded && <div className="mb-4"><Notice tone={sp.reminded === "0" ? "amber" : "mint"}>{sp.reminded === "0" ? "These teachers have no School Pay login yet, so no reminder could be sent. Create logins from Employees." : `Reminder sent to ${String(sp.reminded)} teacher(s).`}</Notice></div>}

      {unrecorded.length > 0 && (
        <div className="mb-4"><Notice tone="amber"><b>Review needed.</b> {unrecorded.length === 1 ? "One published exam has" : `${unrecorded.length} published exams have`} no record of the original passing threshold: {unrecorded.map((e, i) => <span key={e.id}>{i > 0 && ", "}<Link href={`/admin/exams?exam=${e.id}`} className="font-bold underline">{e.name}{e.year ? ` (${e.year})` : ""}</Link></span>)}. Recorded results stay as they are.</Notice></div>
      )}

      <div className="mb-6"><Tabs current={String(exam?.id)} items={exams.map((e) => ({ label: `${e.term} · ${e.name}`, value: String(e.id), href: `/admin/exams?exam=${e.id}` }))} /></div>

      <StatGrid>
        <StatCard label="Exam groups" value={exams.length} note={`${exams.filter((e) => e.status !== "published" && e.status !== "scheduled").length} active`} />
        <StatCard label="Marks entered" value={`${Math.round(pctEntered)}%`} note={`${num(entered)} of ${num(total)}`} tone="blue" />
        <StatCard label="Validation issues" value={invalid} note={invalid ? "Need teacher correction" : "None"} tone={invalid ? "coral" : "brand"} />
        <StatCard label="Published results" value={exams.filter((e) => e.status === "published").length} note={exam?.status === "published" ? "This exam is live" : "Awaiting finalization"} tone="amber" />
      </StatGrid>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="p-5">
          <CardHeader title="Result preparation" subtitle={`${exam?.term ?? ""} examinations by grade and subject`} action={
            <Tabs current={filter} items={[["all", "All"], ["alert", "Alerts"], ["pending", "Pending"], ["ready", "Ready"]].map(([v, l]) => ({ label: l, value: v, href: `${base}&show=${v}` }))} />
          } />
          <RecordList empty="Nothing in this view.">
            {rows.map((r) => {
              const sheet = `/admin/exams/sheet?exam=${exam!.id}&class=${r.class_id}&subject=${r.subject_id}`;
              return (
                <RecordRow
                  key={`${r.class_id}-${r.subject_id}`}
                  item={`${r.class_name} ${r.subject}`}
                  detail={r.invalid ? `${r.invalid} validation error${r.invalid > 1 ? "s" : ""}` : r.entered < r.students ? `${r.entered} / ${r.students} marks entered` : `${r.students} students · Max ${r.max_marks}`}
                  status={r.state === "alert" ? <Badge tone="coral">Alert</Badge> : r.state === "pending" ? <Badge tone="amber">Pending</Badge> : <Badge>Ready</Badge>}
                  action={r.state === "pending" && exam!.status !== "published"
                    ? <form action={remindTeachers.bind(null, exam!.id, r.class_id, r.subject_id)} className="flex justify-end gap-2"><Link href={sheet} className={link}>Open</Link><button className={link}>Remind →</button></form>
                    : <Link href={sheet} className={link}>{r.state === "alert" ? "Review →" : "Open →"}</Link>}
                />
              );
            })}
          </RecordList>
        </Card>

        <div className="space-y-6">
          {exam && (
            <Card className="p-5">
              <CardHeader title={`${exam.term} progress`} subtitle={`Across ${new Set(prep.map((p) => p.class_id)).size} grades`} />
              <div className="mt-4 flex items-center gap-4">
                <Ring value={pctEntered} size={100}><span className="text-[18px] font-bold">{Math.round(pctEntered)}%</span></Ring>
                <div className="text-[12px] text-muted">
                  <Badge tone={exam.status === "published" ? "mint" : exam.status === "marking" ? "amber" : "gray"}>{exam.status.replace("_", " ")}</Badge>
                  {exam.is_final && <Badge tone="blue" className="ml-1">Final exam</Badge>}
                  <p className="mt-2">{invalid} score validation issues</p>
                  <p>{exam.status === "published" ? `Published ${date(exam.published_at!)}` : "Principal finalization required"}</p>
                </div>
              </div>
              {policy && preview && (
                <section aria-label="Pass and fail preview" className="mt-4 rounded-12 border border-line p-3 text-[12px]">
                  <p className="font-bold text-ink">{exam.status === "published" ? "Published outcome" : "If published now"}</p>
                  <p className={`mt-1 ${policy.percent === null ? "text-[#8a5a12]" : "text-muted"}`}><Threshold policy={policy} />{policy.percent !== null && ` ${SUBJECT_RULE_LABEL[policy.subjectRule]}.`}</p>
                  {policy.missing === "setup" && <p className="mt-1 text-[#8a5a12]">No passing percentage is set for {exam.year ?? "this academic year"}. <Link href="/admin/exams/grading#passing" className="font-bold underline">Set it now</Link></p>}
                  {policy.missing === "original" && <p className="mt-1 text-muted">Today’s setting is not applied to it. To judge it again, withdraw it with a reason, check the passing percentage, then publish.{exam.is_final && " Until then, promotion waits for staff to decide each student."}</p>}
                  {policy.missing !== "original" && <dl className="mt-2 grid grid-cols-2 gap-x-4">{([["Pass", preview.pass], ["Fail", preview.fail], ["Pending", preview.pending], ["Staff decide", preview.review]] as const).map(([k, v]) => <div key={k} className="flex justify-between border-t border-line py-1"><dt className="text-muted">{k}</dt><dd className="font-bold text-ink">{num(v)}</dd></div>)}</dl>}
                </section>
              )}
              {exam.status === "published" ? (
                <form action={unpublishExam.bind(null, exam.id)} className="mt-4 space-y-2">
                  <FormField label={policy?.missing === "original" ? "Reason for withdrawing (required)" : "Reason for withdrawing"} name="reason"><Textarea id="reason" name="reason" rows={2} maxLength={500} required={policy?.missing === "original"} minLength={policy?.missing === "original" ? 10 : undefined} /></FormField>
                  <Button variant="secondary" className="w-full">Withdraw results</Button>
                </form>
              ) : (
                <form action={publishExam.bind(null, exam.id)} className="mt-4 space-y-2">
                  {policy && <input type="hidden" name="policy" value={policyKey(policy)} />}
                  {total - entered > 0 && <label className="flex items-center gap-2 text-[11px] text-muted"><input type="checkbox" name="force" /> Publish with missing marks</label>}
                  <SubmitButton className="w-full" pendingText="Publishing…">Finalize & publish results</SubmitButton>
                </form>
              )}
              <form action={setFinalExam.bind(null, exam.id, !exam.is_final)} className="mt-2"><Button variant="ghost" className="w-full">{exam.is_final ? "Stop using as final exam" : "Use as final exam"}</Button></form>
              <p className="mt-1 text-[11px] text-muted">{exam.is_final ? `Publishing this exam decides promotion${exam.year ? ` for ${exam.year}` : ""}.` : "Only the final exam of a year decides promotion."}</p>
              {exam.status === "scheduled" && <form action={setExamStatus.bind(null, exam.id, "in_progress")} className="mt-2"><Button variant="ghost" className="w-full">Mark exam as started</Button></form>}
              {exam.status === "in_progress" && <form action={setExamStatus.bind(null, exam.id, "marking")} className="mt-2"><Button variant="ghost" className="w-full">Open marking</Button></form>}
            </Card>
          )}
          <Card className="p-5">
            <CardHeader title="Exam actions" />
            <ActionList items={[
              { label: "Create exam group", href: "#new-exam" },
              { label: "Configure grading", href: "/admin/exams/grading" },
              { label: "Review missing marks", href: `${base}&show=pending` },
              { label: "Withheld and supplementary results", href: `/admin/exams/holds?exam=${exam?.id ?? ""}` },
              { label: "Promotions", href: `/admin/promotions${exam?.year_id ? `?year=${exam.year_id}` : ""}` },
              { label: "Generate report cards", href: `/admin/exams/report-cards?exam=${exam?.id}` },
            ]} />
          </Card>
          <Card className="p-5" id="new-exam">
            <CardHeader title="Create exam group" subtitle="Blank mark sheets are created for every class" />
            <form action={createExam} className="mt-4 space-y-3">
              <FormField label="Name" name="name"><Input id="name" name="name" placeholder="Monthly test – January" required /></FormField>
              <FormField label="Term" name="term"><Input id="term" name="term" defaultValue="Term 2" required /></FormField>
              <div className="grid grid-cols-2 gap-3">
                <FormField label="Starts" name="starts_on"><Input id="starts_on" name="starts_on" type="date" required /></FormField>
                <FormField label="Ends" name="ends_on"><Input id="ends_on" name="ends_on" type="date" required /></FormField>
              </div>
              <FormField label="Max marks per subject" name="max_marks"><Input id="max_marks" name="max_marks" type="number" defaultValue={100} min={5} max={200} /></FormField>
              <label className="flex items-start gap-2 text-[12px] text-ink"><input type="checkbox" name="is_final" className="mt-[2px]" /> This is the final exam of the year. Publishing it decides promotion.</label>
              <SubmitButton className="w-full" pendingText="Creating…">Create exam</SubmitButton>
            </form>
          </Card>
        </div>
      </div>
    </>
  );
}
