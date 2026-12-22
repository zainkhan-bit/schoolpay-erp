"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { bulkPromotion, correctPromotion, type BulkState } from "@/app/(app)/admin/promotions/actions";
import { ActionForm } from "@/components/ui/action-form";
import { FormField, Notice, Select, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { overridesResult } from "@/lib/promotion-core";

export type SectionOption = { id: number; label: string; name: string; class_name: string; grade: number; free: number };
/** What the case page knows about the student, for showing a choice next to what the rules recommend. */
export type DestinationHints = { recommended: SectionOption | null; now: string | null; grade: number; outcome: string; result: string };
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

/** Class, then section, with the recommendation and the choice side by side before anything is saved. */
function DestinationPicker({ sections, hints, start, warnOverride }: { sections: SectionOption[]; hints: DestinationHints; start: SectionOption | null; warnOverride: boolean }) {
  const classes = [...new Map(sections.map((s) => [s.class_name, s])).values()];
  const [cls, setCls] = useState(start?.class_name ?? classes[0]?.class_name ?? "");
  const [to, setTo] = useState("");
  const inClass = sections.filter((s) => s.class_name === cls);
  const picked = inClass.find((s) => String(s.id) === to);
  const against = warnOverride && picked && overridesResult(hints.outcome, hints.grade, picked.grade);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <FormField label="Class" name="to_class"><Select id="to_class" name="to_class" value={cls} onChange={(e) => { setCls(e.target.value); setTo(""); }}>{classes.map((c) => <option key={c.id} value={c.class_name}>{c.class_name}</option>)}</Select></FormField>
        <FormField label="Section" name="to"><Select id="to" name="to" value={to} onChange={(e) => setTo(e.target.value)} required><option value="">Choose…</option>{inClass.map((s) => <option key={s.id} value={s.id} disabled={s.free <= 0}>{s.name} · {s.free > 0 ? `${s.free} free` : "full"}</option>)}</Select></FormField>
      </div>
      <dl aria-label="Placement before and after" className="rounded-12 border border-line px-3 py-2 text-[12px]">
        <div className="flex justify-between gap-2 py-1"><dt className="text-muted">Recommended</dt><dd className="font-bold text-ink">{hints.recommended?.label ?? "None, staff decide"}</dd></div>
        {hints.now && <div className="flex justify-between gap-2 border-t border-line py-1"><dt className="text-muted">Placed now</dt><dd className="font-bold text-ink">{hints.now}</dd></div>}
        <div className="flex justify-between gap-2 border-t border-line py-1"><dt className="text-muted">Selected</dt><dd className="font-bold text-ink">{picked ? picked.label : "Nothing yet"}{picked && hints.recommended && picked.id !== hints.recommended.id ? " (different)" : ""}</dd></div>
      </dl>
      {against && (
        <div className="rounded-12 bg-amber-soft px-3 py-2 text-[12px] text-[#8a5a12]">
          <p>This goes against the result: {hints.result}.</p>
          <label className="mt-2 flex items-start gap-2 font-bold"><input type="checkbox" name="override" className="mt-[2px]" /> Use Force promotion for this student. My reason below is kept on the record.</label>
        </div>
      )}
    </div>
  );
}

const ACTIONS = [
  ["retry", "Check again", "Reads the current result and setup, and promotes anyone who is now ready."],
  ["place", "Place in a section", "For students who passed but were blocked. Choose where they go."],
  ["repeat", "Confirm repeat", "For students who did not pass. They repeat the class next year."],
  ["complete", "Complete school", "For students who passed the highest class. Their status becomes Graduated."],
  ["force", "Force promotion", "Promotes a student whose result does not allow it. The result itself is not changed."],
] as const;

/** Works on the ticked students, or on one fixed student on the case page. */
export function PromotionActions({ sections, canComplete, only, allowed }: { sections: SectionOption[]; canComplete: boolean; only?: { id: number; rule: string; state: string; hints: DestinationHints }; allowed?: string[] }) {
  const [state, action] = useActionState<BulkState, FormData>(bulkPromotion, undefined);
  const choices = ACTIONS.filter(([k]) => !allowed || allowed.includes(k));
  const [kind, setKind] = useState<string>(choices[0]?.[0] ?? "retry");
  const [count, setCount] = useState(0);
  const [finish, setFinish] = useState(false);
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
      {needsClass && only && (kind !== "force" || !finish) && (
        <DestinationPicker key={kind} hints={only.hints} warnOverride={false} sections={sections.filter((s) => (kind === "repeat" ? s.grade === only.hints.grade : s.grade > only.hints.grade))}
          start={sections.find((s) => (kind === "repeat" ? s.grade === only.hints.grade : s.grade > only.hints.grade)) ?? null} />
      )}
      {kind === "force" && only && canComplete && (
        <label className="flex items-center gap-2 text-[12px] text-ink"><input type="checkbox" checked={finish} onChange={(e) => setFinish(e.target.checked)} /> Complete school instead (highest class)</label>
      )}
      {kind === "force" && only && finish && <input type="hidden" name="to" value="complete" />}
      {needsClass && !only && (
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

/** Change one student's placement after it was decided. Only this student is affected. */
export function CorrectionForm({ caseId, sections, canUndo, impact, graduated, seen, hints }: { caseId: number; sections: SectionOption[]; canUndo: boolean; impact: string | null; graduated: boolean; seen: string; hints: DestinationHints }) {
  const [state, action] = useActionState<BulkState, FormData>(correctPromotion.bind(null, caseId), undefined);
  const [choice, setChoice] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const moving = choice === "move";
  return (
    <ActionForm action={action} className="space-y-3">
      <div ref={ref}><Outcome state={state} /></div>
      <input type="hidden" name="seen" value={seen} />
      <FormField label="What should happen" name="choice">
        <Select id="choice" name="choice" value={choice} onChange={(e) => setChoice(e.target.value)} required>
          <option value="">Choose…</option>
          <option value="keep">Keep the decision as it is</option>
          {canUndo && <option value="undo">Take back the promotion and wait</option>}
          {sections.length > 0 && <option value="move">{graduated ? "Return to a class" : "Change the class or section"}</option>}
        </Select>
      </FormField>
      {moving && <DestinationPicker sections={sections} hints={hints} warnOverride start={sections.find((s) => s.class_name === hints.recommended?.class_name) ?? null} />}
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
