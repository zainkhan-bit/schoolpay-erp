import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { requireSchoolUser } from "@/lib/auth";
import { getScale } from "@/lib/queries/exams";
import { getSubjectRule, listPolicies, policyChanges } from "@/lib/passing";
import { passMark } from "@/lib/promotion-core";
import { sql } from "@/lib/db";
import { date, dateTime } from "@/lib/format";
import { saveSubjectRule } from "../../promotions/actions";
import { savePassingPercent, saveScale } from "../actions";

export const metadata: Metadata = { title: "Grading scale · School Pay" };

export default async function GradingPage({ searchParams }: PageProps<"/admin/exams/grading">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const [scale, rule, policies, changes, [own]] = await Promise.all([getScale(user.schoolId), getSubjectRule(user.schoolId), listPolicies(user.schoolId), policyChanges(user.schoolId),
    sql`select 1 from school_settings where school_id = ${user.schoolId} and key = 'grading_scale'`]);
  const fallback = own ? passMark(scale) : null;
  const current = policies.find((p) => p.is_current) ?? policies[0];
  return (
    <>
      <PageHeader title="Configure grading" subtitle="Grade bands used on mark sheets and report cards" />
      {sp.saved && <div className="mb-4"><Notice>Grading settings saved.</Notice></div>}
      {sp.error && <div className="mb-4"><Notice tone="coral">{sp.error === "percent" ? "Enter a passing percentage between 1 and 100, with at most two decimals." : "Each line needs a grade and a minimum percentage between 0 and 100."}</Notice></div>}
      {current && current.percent === null && fallback === null && <div className="mb-4"><Notice tone="amber"><b>Setup needed.</b> No passing percentage is set for {current.year}, so its final results can’t be published and nobody can be promoted. Set it below.</Notice></div>}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-6" id="passing">
          <CardHeader title="Passing percentage" subtitle="A student passes at or above it. One percentage for the whole school in each academic year" />
          {policies.length === 0 ? <p className="mt-4 text-[12px] text-muted">Add an academic year first.</p> : <>
            <form action={savePassingPercent} className="mt-4 grid items-end gap-3 sm:grid-cols-[1fr_120px_auto]">
              <FormField label="Academic year" name="year_id"><Select id="year_id" name="year_id" defaultValue={current.year_id}>{policies.map((p) => <option key={p.year_id} value={p.year_id}>{p.is_current ? `${p.year} (current)` : p.year}</option>)}</Select></FormField>
              <FormField label="Pass at (%)" name="percent"><Input id="percent" name="percent" type="number" min={1} max={100} step="0.01" defaultValue={current.percent ?? fallback ?? ""} required /></FormField>
              <SubmitButton pendingText="Saving…">Save percentage</SubmitButton>
            </form>
            <ul className="mt-4 divide-y divide-line border-t border-line text-[12px]">{policies.map((p) => (
              <li key={p.year_id} className="flex flex-wrap justify-between gap-2 py-2"><span className="font-bold text-ink">{p.year}</span>
                <span className="text-muted">{p.percent !== null ? <><b className="text-ink">{p.percent}%</b> · {p.set_by ?? "System"}, {date(p.set_at!)}</> : fallback !== null ? <><b className="text-ink">{fallback}%</b> from the grading scale</> : <b className="text-coral-ink">Not set</b>}</span></li>))}</ul>
            <p className="mt-3 text-[11px] text-muted">Used for results published from now on. Results already published keep the percentage they were published with.</p>
            {changes.length > 0 && <details className="mt-3 text-[12px]"><summary className="cursor-pointer font-bold text-brand">History of changes</summary>
              <ul className="mt-2 divide-y divide-line text-muted">{changes.map((c) => <li key={c.id} className="py-2"><b className="text-ink">{c.year}</b> {c.old_percent === null ? `set to ${c.new_percent}%` : `${c.old_percent}% to ${c.new_percent}%`} · {c.by ?? "System"}, {dateTime(c.changed_at)}</li>)}</ul></details>}
          </>}
        </Card>
        <Card className="p-6">
          <CardHeader title="Edit scale" subtitle="One band per line: grade, minimum %, remark" />
          <form action={saveScale} className="mt-4 space-y-4">
            <FormField label="Bands" name="scale"><Textarea id="scale" name="scale" rows={9} defaultValue={scale.map((b) => `${b.grade}, ${b.min}, ${b.remark}`).join("\n")} className="font-mono" /></FormField>
            <SubmitButton pendingText="Saving…">Save scale</SubmitButton>
          </form>
        </Card>
        <Card className="p-6">
          <CardHeader title="Current scale" />
          <table className="mt-4 w-full text-[12px]"><thead><tr className="text-left text-[10px] text-muted uppercase"><th className="py-2">Grade</th><th>From</th><th>Remark</th></tr></thead>
            <tbody>{scale.map((b) => <tr key={b.grade} className="border-t border-line"><td className="py-2 font-bold">{b.grade}</td><td>{b.min}%</td><td className="text-muted">{b.remark}</td></tr>)}</tbody></table>
        </Card>
        <Card className="p-6" id="promotion">
          <CardHeader title="Promotion rule" subtitle="What happens when only one subject is below the passing percentage" />
          <form action={saveSubjectRule} className="mt-4 space-y-4">
            <FormField label="Passed overall but below the passing percentage in a subject" name="subject_rule">
              <Select id="subject_rule" name="subject_rule" defaultValue={rule}>
                <option value="review">Ask staff to decide</option>
                <option value="fail">Counts as not passed</option>
                <option value="ignore">Promote on the overall result</option>
              </Select>
            </FormField>
            <SubmitButton pendingText="Saving…">Save rule</SubmitButton>
            <p className="text-[11px] text-muted">Used for results published from now on.</p>
          </form>
        </Card>
      </div>
    </>
  );
}
