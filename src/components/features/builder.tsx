import type { ReactNode } from "react";
import { Card, CardHeader } from "@/components/ui/card";
import { plain, type Say } from "@/lib/family-language";

/** Figma 57–61 builder frame: form on the left, workflow checklist and validation card on the right. */
export function BuilderLayout({ children, steps, summary, actions, preview, t = plain }: {
  t?: Say;
  children: ReactNode;
  steps: { label: string; done: boolean }[];
  summary: [string, ReactNode][];
  actions: ReactNode;
  preview?: ReactNode;
}) {
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-6">
        {children}
        {preview}
      </div>
      <div className="space-y-6">
        <Card className="p-5">
          <CardHeader title={t("Workflow checklist")} subtitle={t("Required checks and next actions")} />
          <dl className="mt-4 space-y-2 border-b border-line pb-4 text-[12px]">
            {summary.map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd className="text-end font-bold text-ink">{v}</dd></div>)}
          </dl>
          <ol className="mt-4 space-y-3">
            {steps.map((s, i) => (
              <li key={s.label} className="flex items-center gap-3 text-[12px]">
                <span className={`flex size-6 items-center justify-center rounded-full text-[11px] font-bold ${s.done ? "bg-brand text-paper" : "bg-canvas text-muted"}`}>{s.done ? "✓" : i + 1}</span>
                <span className="font-bold text-ink">{s.label}</span>
              </li>
            ))}
          </ol>
        </Card>
        <Card className="p-5">
          <CardHeader title={t("Review & validation")} subtitle={t("Required fields must be completed. Changes are recorded in the audit log.")} />
          <div className="mt-4 flex flex-wrap gap-2">{actions}</div>
          <p className="mt-4 text-[11px] text-muted">{t("Need help? Contact your school administrator.")}</p>
        </Card>
      </div>
    </div>
  );
}

export function StudentPicker({ students, defaultValue, name = "student" }: { students: { admission_no: string; full_name: string; label: string }[]; defaultValue?: string; name?: string }) {
  return (
    <>
      <input id={name} name={name} list={`${name}-list`} defaultValue={defaultValue} placeholder="Type admission number or name" autoComplete="off"
        className="h-[42px] w-full rounded-12 border border-line bg-paper px-3 text-[13px] text-ink outline-none focus:border-brand" />
      <datalist id={`${name}-list`}>{students.map((s) => <option key={s.admission_no} value={`${s.admission_no} · ${s.full_name} · ${s.label ?? ""}`} />)}</datalist>
    </>
  );
}
