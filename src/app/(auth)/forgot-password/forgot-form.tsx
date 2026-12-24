"use client";

import Link from "next/link";
import { useActionState } from "react";
import { FormField, Input, Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { requestReset, type FormState } from "../actions";

export function ForgotForm() {
  const [state, action] = useActionState<FormState, FormData>(requestReset, undefined);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      {state?.ok && <Notice>{state.ok}</Notice>}
      {state?.devLink && (
        <Notice tone="blue">
          Demo mode: email is not connected. <Link href={state.devLink} className="underline">Open the reset link</Link>.
        </Notice>
      )}
      <FormField label="SchoolPay ID, school login or personal email" name="email" error={state?.fieldErrors?.email}>
        <Input id="email" name="email" type="text" inputMode="email" autoCapitalize="none" placeholder="name@school.edu.pk" required />
      </FormField>
      <SubmitButton pendingText="Sending…">Send reset link</SubmitButton>
    </form>
  );
}
