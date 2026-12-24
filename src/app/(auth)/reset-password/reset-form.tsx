"use client";

import { useActionState } from "react";
import { FormField, Input } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { resetPassword, type FormState } from "../actions";

export function ResetForm({ token, kind = "reset" }: { token: string; kind?: "reset" | "recover" }) {
  const [state, action] = useActionState<FormState, FormData>(resetPassword, undefined);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="kind" value={kind} />
      <FormField label="New password" name="password" error={state?.fieldErrors?.password} hint="(10+ characters, letters and numbers)">
        <Input id="password" name="password" type="password" autoComplete="new-password" required />
      </FormField>
      <FormField label="Confirm password" name="confirm" error={state?.fieldErrors?.confirm}>
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required />
      </FormField>
      <SubmitButton pendingText="Updating…">Update password</SubmitButton>
    </form>
  );
}
