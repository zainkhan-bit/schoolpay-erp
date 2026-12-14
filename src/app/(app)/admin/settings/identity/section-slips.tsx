"use client";

import { useActionState } from "react";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { Button } from "@/components/ui/button";
import { issueSectionAccounts, type SlipsState } from "@/lib/actions/identity";

/** Issue student accounts for a whole section and print one activation slip per student. */
export function SectionSlips({ sections }: { sections: { id: number; label: string }[] }) {
  const [state, action] = useActionState<SlipsState, FormData>(issueSectionAccounts, undefined);
  return (
    <Card className="mt-4 p-5">
      <CardHeader title="Student accounts for a class" subtitle="Creates accounts for students who don't have one and prints activation slips. Each link works once and expires in 14 days." />
      <form action={action} className="mt-4 flex flex-wrap items-end gap-3 print:hidden">
        <FormField label="Section" name="section_id">
          <Select id="section_id" name="section_id" required defaultValue="">
            <option value="" disabled>Choose a section</option>
            {sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </Select>
        </FormField>
        <SubmitButton pendingText="Issuing…">Issue accounts and slips</SubmitButton>
        {state?.slips && <Button type="button" variant="secondary" onClick={() => window.print()}>Print slips</Button>}
      </form>
      {state?.error && <div className="mt-3"><Notice tone="amber">{state.error}</Notice></div>}
      {state?.slips && (
        <div className="sheet mt-4 grid gap-3 sm:grid-cols-2">
          {state.slips.map((s) => (
            <div key={s.uid} className="break-inside-avoid rounded-xl border border-dashed border-line p-4 text-[12px]">
              <p className="text-[14px] font-bold text-ink">{s.name}</p>
              <p className="mt-1">Student ID: <span className="font-mono font-bold">{s.uid}</span></p>
              <p className="break-all">School email: <span className="font-mono">{s.address}</span></p>
              <p className="mt-2 text-muted">Open this link once to choose a password:</p>
              <p className="break-all font-mono text-[11px] text-ink">{s.link}</p>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
