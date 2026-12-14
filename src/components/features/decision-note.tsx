"use client";

import { useId, useState } from "react";
import { FormField, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";

export function DecisionNote({ action, label, recipient, subject, message, danger = false }: {
  action: (form: FormData) => Promise<void>;
  label: string;
  recipient: string;
  subject: string;
  message: string;
  danger?: boolean;
}) {
  const [note, setNote] = useState("");
  const id = useId();
  return <details className="mt-3 rounded-12 border border-line p-3">
    <summary className="cursor-pointer text-sm font-bold">{label}</summary>
    <form action={action} className="mt-3 grid gap-3">
      <FormField label="Reason" name={id}>
        <Textarea id={id} name="note" required minLength={5} maxLength={500} rows={3}
          value={note} onChange={(event) => setNote(event.target.value)} />
      </FormField>
      <div className="rounded-12 bg-canvas p-3 text-xs">
        <p className="font-bold">{recipient ? `Email preview to ${recipient}` : "Decision record preview · no email address"} </p>
        <p className="mt-2 font-bold">{subject}</p>
        <p className="mt-1 whitespace-pre-wrap">{message}{note.trim()}</p>
      </div>
      <SubmitButton size="sm" variant={danger ? "danger" : "secondary"} disabled={note.trim().length < 5}>{label}</SubmitButton>
    </form>
  </details>;
}
