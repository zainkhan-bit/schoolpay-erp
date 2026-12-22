"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { moveStudentSection, type MoveState } from "@/app/(app)/admin/students/[id]/section/actions";
import { ActionForm } from "@/components/ui/action-form";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";

type Choice = { id: number; label: string; free: number };

export function SectionMoveForm({ studentId, from, sections, today, since }: { studentId: number; from: { id: number; label: string }; sections: Choice[]; today: string; since: string }) {
  // the section shown when the page opened: a retry or a second editor is recognised by it
  const [origin] = useState(from);
  const [state, action] = useActionState<MoveState, FormData>(moveStudentSection.bind(null, studentId, origin.id), undefined);
  const [to, setTo] = useState("");
  const picked = sections.find((s) => String(s.id) === to);
  if (state?.ok) return <div className="space-y-3"><Notice>{state.ok}</Notice><Link href={`/admin/students/${studentId}#accounts`} className="text-[12px] font-bold text-brand hover:underline">Open the student record</Link></div>;
  return (
    <ActionForm action={action} className="space-y-4">
      {state?.error && <Notice tone={state.confirm ? "amber" : "coral"}>{state.error}</Notice>}
      <FormField label="New section" name="section_id">
        <Select id="section_id" name="section_id" value={to} onChange={(e) => setTo(e.target.value)} required>
          <option value="">Choose…</option>
          {sections.map((s) => <option key={s.id} value={s.id} disabled={s.free <= 0}>{s.label} · {s.free > 0 ? `${s.free} free` : "full"}</option>)}
        </Select>
      </FormField>
      <p className="rounded-12 border border-line px-3 py-2 text-[12px] text-ink">{origin.label} to <b>{picked?.label ?? "…"}</b></p>
      <FormField label="Effective from" name="effective_on"><Input id="effective_on" name="effective_on" type="date" defaultValue={today} min={since} max={today} required /></FormField>
      <FormField label="Reason (required)" name="reason"><Textarea id="reason" name="reason" rows={3} minLength={10} maxLength={500} required /></FormField>
      {state?.confirm && (
        <div className="rounded-12 bg-amber-soft px-3 py-2 text-[12px] text-[#8a5a12]">
          <p>{state.confirm}</p>
          <label className="mt-2 flex items-start gap-2 font-bold"><input type="checkbox" name="ack" className="mt-[2px]" /> I have read this. Keep these records and move the student.</label>
        </div>
      )}
      <SubmitButton pendingText="Moving…">Change section</SubmitButton>
    </ActionForm>
  );
}
