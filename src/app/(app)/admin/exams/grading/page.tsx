import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Notice, Select, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { requireSchoolUser } from "@/lib/auth";
import { getScale } from "@/lib/queries/exams";
import { getSubjectRule } from "@/lib/promotion";
import { passMark } from "@/lib/promotion-core";
import { saveSubjectRule } from "../../promotions/actions";
import { saveScale } from "../actions";

export const metadata: Metadata = { title: "Grading scale · School Pay" };

export default async function GradingPage({ searchParams }: PageProps<"/admin/exams/grading">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const [scale, rule] = await Promise.all([getScale(user.schoolId), getSubjectRule(user.schoolId)]);
  const pass = passMark(scale);
  return (
    <>
      <PageHeader title="Configure grading" subtitle="Grade bands used on mark sheets and report cards" />
      {sp.saved && <div className="mb-4"><Notice>Grading settings saved.</Notice></div>}
      {sp.error && <div className="mb-4"><Notice tone="coral">Each line needs a grade and a minimum percentage between 0 and 100.</Notice></div>}
      <div className="grid gap-6 lg:grid-cols-2">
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
          <CardHeader title="Promotion rule" subtitle={pass === null ? "This scale has no failing grade, so every student needs a staff decision" : `Pass mark: ${pass}%, the lowest grade on the scale that isn’t a fail`} />
          <form action={saveSubjectRule} className="mt-4 space-y-4">
            <FormField label="Passed overall but below the pass mark in a subject" name="subject_rule">
              <Select id="subject_rule" name="subject_rule" defaultValue={rule}>
                <option value="review">Ask staff to decide</option>
                <option value="fail">Counts as not passed</option>
                <option value="ignore">Promote on the overall result</option>
              </Select>
            </FormField>
            <SubmitButton pendingText="Saving…">Save rule</SubmitButton>
            <p className="text-[11px] text-muted">Used the next time results are published or promotions are checked. Students already promoted are not moved.</p>
          </form>
        </Card>
      </div>
    </>
  );
}
