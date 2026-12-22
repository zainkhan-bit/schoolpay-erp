"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { bulkPromotion, correctPromotion, type BulkState } from "@/app/(app)/admin/promotions/actions";
import { ActionForm } from "@/components/ui/action-form";
import { FormField, Notice, Select, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";

export type SectionOption = { id: number; label: string; grade: number; free: number };
const FORM = "promotion-cases";
const boxes = () => Array.from(document.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name=cases][form=${FORM}]`));

function Outcome({ state }: { state: BulkState }) {
  if (!state) return null;
  return (
    <div className="space-y-2">
      {state.error && <Notice tone="coral">{state.error}</Notice>}
      {state.title && <Notice tone={state.outcomes?.some((o) => !o.ok) ? "amber" : "mint"}>{state.title}</Notice>}
      {state.outcomes && state.outcomes.length > 0 && (
        <ul aria-label="Result for each student" className="max-h-60 divide-y divide-line overflow-auto rounded-12 border border-line bg-paper px-3 text-[12px]" tabIndex={0}>
          {state.outcomes.map((o, i) => (
            <li key={`${o.studentId}-${i}`} className="py-2"><b className="text-ink">{o.name}</b> <span className={o.ok ? "text-brand" : "text-[#a23b22]"}>{o.message}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Tick box for one student in the promotions list. */
export const CaseCheckbox = ({ id, name }: { id: number; name: string }) => <input type="checkbox" name="cases" value={id} form={FORM} aria-label={`Select ${name}`} className="size-4 accent-brand" />;

export function SelectAllCases() {
  return <input type="checkbox" aria-label="Select every student on this page" className="size-4 accent-brand" onChange={(e) => { for (const b of boxes()) b.checked = e.target.checked; document.dispatchEvent(new Event("change")); }} />;
}

const ACTIONS = [
  ["retry", "Check again", "Reads the current result and setup, and promotes anyone who is now ready."],
  ["place", "Place in a section", "For students who passed but were blocked. Choose where they go."],
  ["repeat", "Confirm repeat", "For students who did not pass. They repeat the class next year."],
  ["complete", "Complete school", "For students who passed the highest class. Their status becomes Graduated."],
  ["force", "Force promotion", "Promotes a student whose result does not allow it. The result itself is not changed."],
] as const;

/** Works on the ticked students, or on one fixed student on the case page. */
export function PromotionActions({ sections, canComplete, only, allowed }: { sections: SectionOption[]; canComplete: boolean; only?: { id: number; rule: string; state: string }; allowed?: string[] }) {
  const [state, action] = useActionState<BulkState, FormData>(bulkPromotion, undefined);
  const choices = ACTIONS.filter(([k]) => !allowed || allowed.includes(k));
  const [kind, setKind] = useState<string>(choices[0]?.[0] ?? "retry");
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (only) return;
    const sync = () => setCount(boxes().filter((b) => b.checked).length);
    document.addEventListener("change", sync);
    sync();
    return () => document.removeEventListener("change", sync);
  }, [only, state]);
  const chosen = choices.find(([k]) => k === kind) ?? choices[0];
  if (!chosen) return null;
  const needsClass = kind === "force" || kind === "place" || kind === "repeat";
  return (
    <ActionForm action={action} id={only ? undefined : FORM} className="space-y-3">
      {only && <input type="hidden" name="cases" value={only.id} />}
      <Outcome state={state} />
      <FormField label={only ? "Action" : `With ${count} selected`} name="action">
        <Select id="action" name="action" value={kind} onChange={(e) => setKind(e.target.value)}>{choices.map(([k, text]) => <option key={k} value={k}>{text}</option>)}</Select>
      </FormField>
      <p className="text-[11px] text-muted">{chosen[2]}</p>
      {kind === "force" && only && (
        <dl className="rounded-12 bg-amber-soft px-3 py-2 text-[12px] text-[#8a5a12]"><dt className="font-bold">Status now: {only.state}</dt><dd>Rule being overridden: {only.rule}</dd></dl>
      )}
      {needsClass && (
        <FormField label={kind === "repeat" ? "Section" : "Promote into"} name="to">
          <Select id="to" name="to" key={kind} defaultValue="" required={kind !== "repeat"}>
            <option value="">{kind === "repeat" ? "Same section as now" : "Choose class and section"}</option>
            {kind === "force" && canComplete && <option value="complete">Complete school (highest class only)</option>}
            {sections.map((s) => <option key={s.id} value={s.id} disabled={s.free <= 0}>{s.label} · {s.free > 0 ? `${s.free} free` : "full"}</option>)}
          </Select>
        </FormField>
      )}
      {(kind === "force" || kind === "repeat") && (
        <FormField label={kind === "force" ? "Reason (required)" : "Note"} name="reason"><Textarea id="reason" name="reason" rows={3} maxLength={500} required={kind === "force"} minLength={kind === "force" ? 10 : undefined} /></FormField>
      )}
      <SubmitButton className="w-full" variant={kind === "force" ? "danger" : "primary"} disabled={!only && count === 0} pendingText="Working…">{chosen[1]}</SubmitButton>
    </ActionForm>
  );
}

export function CorrectionForm({ caseId, sections, canUndo, impact, graduated }: { caseId: number; sections: SectionOption[]; canUndo: boolean; impact: string | null; graduated: boolean }) {
  const [state, action] = useActionState<BulkState, FormData>(correctPromotion.bind(null, caseId), undefined);
  const [choice, setChoice] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const moving = Number(choice) > 0;
  return (
    <ActionForm action={action} className="space-y-3">
      <div ref={ref}><Outcome state={state} /></div>
      <FormField label="What should happen" name="choice">
        <Select id="choice" name="choice" value={choice} onChange={(e) => setChoice(e.target.value)} required>
          <option value="">Choose…</option>
          <option value="keep">Keep the decision as it is</option>
          {canUndo && <option value="undo">Take back the promotion and wait</option>}
          <optgroup label={graduated ? "Return to class" : "Move to"}>{sections.map((s) => <option key={s.id} value={s.id} disabled={s.free <= 0}>{s.label} · {s.free > 0 ? `${s.free} free` : "full"}</option>)}</optgroup>
        </Select>
      </FormField>
      {impact && moving && (
        <div className="rounded-12 bg-amber-soft px-3 py-2 text-[12px] text-[#8a5a12]">
          <p>{impact}</p>
          <label className="mt-2 flex items-start gap-2 font-bold"><input type="checkbox" name="ack" className="mt-[2px]" /> I have read this. Keep these records and move the student.</label>
        </div>
      )}
      <FormField label="Reason (required)" name="reason"><Textarea id="reason" name="reason" rows={3} minLength={10} maxLength={500} required /></FormField>
      <SubmitButton className="w-full" pendingText="Saving…">Save correction</SubmitButton>
    </ActionForm>
  );
}
