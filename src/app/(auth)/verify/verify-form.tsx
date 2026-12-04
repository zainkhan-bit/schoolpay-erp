"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { FormField, Input, Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { resendMfa, verifyMfa, type FormState } from "../actions";

export function VerifyForm() {
  const [state, action] = useActionState<FormState, FormData>(verifyMfa, undefined);
  const [resent, resend] = useActionState<FormState, FormData>(resendMfa, undefined);
  return (
    <div className="flex flex-col gap-4">
      {state?.error && <Notice tone="coral">{state.error}</Notice>}
      {resent?.ok && <Notice>{resent.ok}</Notice>}
      <form action={action} className="flex flex-col gap-4">
        <FormField label="Verification code" name="code" error={state?.fieldErrors?.code}>
          <Input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="Enter six digits" required className="tracking-[0.4em]" />
        </FormField>
        <SubmitButton pendingText="Verifying…">Verify identity</SubmitButton>
      </form>
      <form action={resend}>
        <Button variant="secondary" className="w-full">Resend code</Button>
      </form>
    </div>
  );
}
