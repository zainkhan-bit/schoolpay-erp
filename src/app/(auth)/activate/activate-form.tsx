"use client";

import { useActionState } from "react";
import { FormField, Input, Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { activateAccount, type FormState } from "../actions";

export function ActivateForm({ token }: { token: string }) {
  const [state, action] = useActionState<FormState, FormData>(activateAccount, undefined);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      {state?.error && <Notice tone="coral">{state.error}</Notice>}
      <input type="hidden" name="token" value={token} />
      <FormField label="Choose a password" name="password" error={state?.fieldErrors?.password} hint="(10+ characters, letters and numbers)">
        <Input id="password" name="password" type="password" autoComplete="new-password" required />
      </FormField>
      <FormField label="Confirm password" name="confirm" error={state?.fieldErrors?.confirm}>
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required />
      </FormField>
      <SubmitButton pendingText="Activating…">Activate account</SubmitButton>
    </form>
  );
}
