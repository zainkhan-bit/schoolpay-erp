"use client";

import { useActionState } from "react";
import { askAssistant } from "@/app/(app)/admin/assistant/actions";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Notice, Select, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";

export function AssistantForm({ tasks, hasHistory, disabled }: { tasks: [string, string][]; hasHistory: boolean; disabled?: boolean }) {
  const [state, action] = useActionState(askAssistant, undefined);
  return (
    <form action={action}>
      <Card className="p-6">
        <CardHeader title="Ask the assistant" subtitle="Drafts use aggregated school figures only. Nothing is changed or sent automatically." />
        {state?.error && <div className="mt-4"><Notice tone="coral">{state.error}</Notice></div>}
        {state?.note && <div className="mt-4"><Notice tone="amber">{state.note}</Notice></div>}
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <FormField label="Task" name="task"><Select id="task" name="task" defaultValue="attendance">{tasks.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></FormField>
          <FormField label="Data scope" name="scope"><Select id="scope" name="scope" defaultValue="school"><option value="school">Current school</option></Select></FormField>
          <FormField label="Conversation" name="conversation"><Select id="conversation" name="conversation" defaultValue={hasHistory ? "continue" : "new"}><option value="new">New conversation</option>{hasHistory && <option value="continue">Continue conversation</option>}</Select></FormField>
          <div className="sm:col-span-3">
            <FormField label="Instructions (optional)" name="prompt"><Textarea id="prompt" name="prompt" rows={3} maxLength={600} placeholder="e.g. Keep it short and mention the Grade 7 follow-up" /></FormField>
          </div>
        </div>
        <div className="mt-4 flex justify-end"><SubmitButton disabled={disabled} pendingText="Generating…">Generate draft</SubmitButton></div>
      </Card>
    </form>
  );
}
