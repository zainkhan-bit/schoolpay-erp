import type { Metadata } from "next";
import Link from "next/link";
import { CaseCheckbox, PromotionActions, SelectAllCases } from "@/components/features/promotion-forms";
import { Threshold } from "@/components/features/threshold";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, type Tone } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { FilterBar, FilterSelect } from "@/components/ui/filter-bar";
import { Notice } from "@/components/ui/form";
import { Pager } from "@/components/ui/pager";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { DataTable } from "@/components/ui/table";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { date, num } from "@/lib/format";
import { sectionsIn } from "@/lib/promotion";
import { examPolicy, SUBJECT_RULE_LABEL } from "@/lib/passing";
import { listExams } from "@/lib/queries/exams";
import { STATE_LABEL, showPercent, type CaseState } from "@/lib/promotion-core";
import { CASE_VIEWS, listCases, readCaseFilter, yearSummary } from "@/lib/queries/promotions";
import { pageParam, param } from "@/lib/school-filters";
import { checkYear, startYear } from "./actions";

export const metadata: Metadata = { title: "Promotions · School Pay" };
const PATH = "/admin/promotions";
const TONE: Record<CaseState, Tone> = { promoted: "mint", repeating: "blue", graduated: "mint", failed: "coral", review: "amber", pending: "gray", blocked: "coral", final_class: "amber", excluded: "gray" };

export default async function PromotionsPage({ searchParams }: PageProps<"/admin/promotions">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const { years, year, classes, sections, filter: f } = await readCaseFilter(user.schoolId, sp);
  if (!year) {
    return (
      <>
        <PageHeader title="Promotions" subtitle="Move students up when final results are published" />
        <Card className="p-6"><p className="text-[13px] text-muted">Add an academic year first. Promotion moves students from one year to the next.</p><ButtonLink href="/admin/setup?step=year" className="mt-4">Add academic year</ButtonLink></Card>
      </>
    );
  }
  const [{ rows, total, page, pageSize }, s] = await Promise.all([listCases(user.schoolId, year.id, f, { page: pageParam(sp) }), yearSummary(user.schoolId, year.id)]);
  const exam = s.exam && (await listExams(user.schoolId)).find((e) => e.id === s.exam!.id);
  const policy = await examPolicy(user.schoolId, exam ?? { status: "", year_id: year.id, pass_percent: null, pass_source: null, pass_subject_rule: null });
  const destinations = s.next ? await sectionsIn(sql, user.schoolId, s.next.id) : [];
  const params = { year: year.id, q: f.q, view: f.view, class: f.classId, section: f.sectionId };
  const failed = param(sp, "failed")?.slice(0, 300);
  const examLink = s.exam && <Link href={`/admin/exams?exam=${s.exam.id}`} className="font-bold underline">{s.exam.name}</Link>;
  return (
    <>
      <PageHeader title="Promotions" subtitle={`${year.name}${s.next ? ` to ${s.next.name}` : ""}`} actions={
        <form action={checkYear.bind(null, year.id)}><SubmitButton size="sm" variant="secondary" pendingText="Checking…">Check promotions</SubmitButton></form>
      } />
      <div className="mb-4 space-y-3">
        {sp.checked && <Notice>Promotions are up to date with the current results and setup.</Notice>}
        {failed && <Notice tone="coral">Could not check {failed}. Nothing was changed there. Choose Check promotions to try again; classes already done are not repeated.</Notice>}
        {sp.started !== undefined && <Notice>The new year has started. {num(Number(sp.started) || 0)} students moved into their new classes{Number(sp.carried) > 0 ? ` and ${num(Number(sp.carried))} without a decision stay in their class for now` : ""}.</Notice>}
        {sp.error === "closed" && <Notice tone="coral">That year is already finished, so it can’t be made current again.</Notice>}
        {policy.missing === "original" && <Notice tone="amber"><b>Review needed.</b> The threshold {examLink} was published with is unavailable. Decisions already recorded stay, and nobody is promoted from it automatically. Decide each student with a reason, or withdraw the exam and publish it again.</Notice>}
        {policy.missing === "setup" && <Notice tone="amber"><b>Setup needed.</b> No passing percentage is set for {year.name}, so nobody can be promoted. <Link href="/admin/exams/grading#passing" className="font-bold underline">Set the passing percentage</Link></Notice>}
        {!s.exam && <Notice tone="amber">No exam is marked as the final exam of {year.name}, so nobody can be promoted yet. <Link href="/admin/exams" className="font-bold underline">Open Exams &amp; results</Link> and choose “Use as final exam”.</Notice>}
        {s.exam && s.exam.status !== "published" && <Notice tone="amber">{examLink} is the final exam and has not been published. Promotion is worked out when it is.</Notice>}
        {!s.next && <Notice tone="amber">The year after {year.name} has not been set up, so students who pass are held as blocked. <Link href="/admin/setup?step=year" className="font-bold underline">Add the next academic year</Link>, then choose Check promotions.</Notice>}
        {s.exam?.status === "published" && s.unchecked > 0 && <Notice tone="amber">{num(s.unchecked)} students in {year.name} have not been checked yet. Choose Check promotions.</Notice>}
      </div>

      <StatGrid>
        <StatCard label="Promoted" value={num(s.promoted)} note={s.graduated ? `${num(s.graduated)} completed school` : s.next ? `Into ${s.next.name}` : "Next year not set up"} />
        <StatCard label="Repeating" value={num(s.repeating)} note="Confirmed by staff" tone="blue" />
        <StatCard label="Needs attention" value={num(s.attention)} note={s.excluded ? `${num(s.excluded)} left the school` : "Undecided or blocked"} tone="amber" />
        <StatCard label="Result changed" value={num(s.flagged)} note="After the decision" tone="coral" />
      </StatGrid>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="min-w-0 p-5">
          <CardHeader title="Students" subtitle="Tick students to act on them together, or open one for the full record" />
          <FilterBar path={PATH} params={params} total={total} noun={["student", "students"]} search={{ value: f.q, label: "Student", placeholder: "Name or admission no." }}
            chips={[
              f.q && { label: `“${f.q}”`, keys: ["q"] },
              f.view && { label: CASE_VIEWS.find(([k]) => k === f.view)![1], keys: ["view"] },
              f.classId && { label: classes.find((c) => c.id === f.classId)!.name, keys: ["class", "section"] },
              f.sectionId && { label: `Section ${sections.find((x) => x.id === f.sectionId)!.label}`, keys: ["section"] },
            ]}>
            <FilterSelect label="From year" name="year" value={year.id} options={years.map((y) => [y.id, y.is_current ? `${y.name} (current)` : y.name] as const)} />
            <FilterSelect label="Status" name="view" value={f.view} options={[["", "Any status"], ...CASE_VIEWS]} width="w-[190px]" />
            <FilterSelect label="Class" name="class" value={f.classId} options={[["", "All classes"], ...classes.map((c) => [c.id, c.name] as const)]} width="w-[130px]" />
            <FilterSelect label="Section" name="section" value={f.sectionId} options={[["", "All sections"], ...sections.filter((x) => !f.classId || x.class_id === f.classId).map((x) => [x.id, x.label] as const)]} width="w-[130px]" />
          </FilterBar>
          <div className="mt-4">
            <DataTable rows={rows} rowKey={(r) => r.id} caption="Promotion of each student" empty={Object.values(f).some(Boolean) ? "No students match these filters." : "Nobody has been checked yet. This fills in when the final exam is published."} columns={[
              { key: "x", header: <SelectAllCases />, className: "w-8", cell: (r) => <CaseCheckbox id={r.id} name={r.student} /> },
              { key: "s", header: "Student", cell: (r) => <><Link href={`${PATH}/${r.id}`} className="font-bold text-ink hover:text-brand">{r.student}</Link><span className="block text-[11px] text-muted">{r.admission_no} · {r.from_label ?? "No class"}</span></> },
              { key: "r", header: "Result", cell: (r) => r.percent === null ? "—" : `${showPercent(r.percent, policy.percent)}${r.grade ? ` · ${r.grade}` : ""}` },
              { key: "st", header: "Status", cell: (r) => <span className="flex flex-wrap gap-1"><Badge tone={TONE[r.state]}>{STATE_LABEL[r.state]}</Badge>{r.flag && <Badge tone="coral">Result changed</Badge>}{r.forced && <Badge tone="amber">Forced</Badge>}</span> },
              { key: "t", header: "Next class", cell: (r) => r.to_label ? `${r.to_label}, ${r.to_year}` : "—" },
              { key: "w", header: "Why", cell: (r) => <span className="line-clamp-3 min-w-[180px] max-w-[300px] text-[11px]">{r.flag ? r.flag_reason : r.reason}</span> },
            ]} />
          </div>
          <Pager page={page} pageSize={pageSize} total={total} params={params} path={PATH} />
        </Card>
        <div className="space-y-6">
          <Card className="p-5">
            <CardHeader title="Decide for selected students" subtitle="Each student is handled on their own, so one problem doesn’t stop the rest" />
            <div className="mt-4"><PromotionActions sections={destinations.map((d) => ({ id: d.id, label: `${d.class_name}${d.name}`, name: d.name, class_name: d.class_name, grade: d.grade, free: d.capacity - d.taken }))} canComplete /></div>
          </Card>
          {s.next && (
            <Card className="p-5">
              <CardHeader title={s.next.is_current ? `${s.next.name} is running` : `Start ${s.next.name}`} subtitle={s.next.is_current ? "New decisions move students straight away" : `Starts ${date(s.next.starts_on)}`} />
              {!s.next.is_current && year.is_current && (
                <form action={startYear.bind(null, s.next.id, year.id)} className="mt-3">
                  <p className="text-[12px] text-muted">Until then, students stay in their {year.name} classes and their new places are held.</p>
                  <ConfirmButton variant="secondary" className="mt-3 w-full" title={`Start ${s.next.name} now?`} confirmLabel="Start the year"
                    body={<>{num(s.promoted + s.repeating)} students move into their places. {s.waiting + s.unchecked > 0 ? `${num(s.waiting + s.unchecked)} have no decision yet and stay in their current class until one is made. ` : ""}{year.name} is closed and can’t be made current again.</>}>Start the year now</ConfirmButton>
                </form>
              )}
            </Card>
          )}
          <Card className="p-5">
            <CardHeader title="Rules in use" />
            <ul className="mt-3 list-disc space-y-1 pl-4 text-[12px] text-muted">
              <li>Next class is one grade up, in the section with the same name, or the first section if there is none.</li>
              <li>Places go in roll number order until the section is full.</li>
              <li><Threshold policy={policy} />{policy.percent !== null && ` ${SUBJECT_RULE_LABEL[policy.subjectRule]}.`} <Link href="/admin/exams/grading#passing" className="font-bold text-brand underline">Passing rules</Link></li>
              <li>The highest class completes school once staff confirm.</li>
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
