"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { FormField, Input, Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { resendMfa, switchToEmailCode, verifyMfa, type FormState } from "../actions";

export type Method = "app" | "email" | "backup";

export function VerifyForm({ method, hasApp, hasBackups }: { method: Method; hasApp: boolean; hasBackups: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(verifyMfa, undefined);
  const [resent, resend] = useActionState<FormState, FormData>(resendMfa, undefined);
  const backup = method === "backup";
  return (
    <div className="flex flex-col gap-4">
      {state?.error && <Notice tone="coral">{state.error}</Notice>}
      {resent?.error && <Notice tone="coral">{resent.error}</Notice>}
      {resent?.ok && <Notice>{resent.ok}</Notice>}
      <form action={action} className="flex flex-col gap-4">
        <input type="hidden" name="method" value={method} />
        <FormField label={backup ? "Backup code" : method === "app" ? "Code from your authenticator app" : "Verification code"} name="code" error={state?.fieldErrors?.code}>
          <Input
            key={method}
            id="code"
            name="code"
            inputMode={backup ? "text" : "numeric"}
            autoComplete="one-time-code"
            autoFocus
            maxLength={backup ? 9 : 6}
            placeholder={backup ? "xxxx-xxxx" : "Enter six digits"}
            required
            className="tracking-[0.4em]"
          />
        </FormField>
        <SubmitButton pendingText="Verifying…">Verify identity</SubmitButton>
      </form>
      {method === "email" && (
        <form action={resend}>
          <Button variant="secondary" className="w-full">Resend code</Button>
        </form>
      )}
      <div className="flex flex-col gap-2 border-t border-line pt-4 text-[12px]">
        <p className="font-bold text-ink">Other ways to verify</p>
        {method !== "app" && hasApp && <Link href="/verify?method=app" className="font-bold text-brand hover:underline">Use my authenticator app</Link>}
        {method !== "email" && (
          <form action={switchToEmailCode}>
            <button className="font-bold text-brand hover:underline">Email me a code instead</button>
          </form>
        )}
        {method !== "backup" && hasBackups && <Link href="/verify?method=backup" className="font-bold text-brand hover:underline">Use a backup code</Link>}
        <Link href="/login" className="text-muted hover:underline">Start over and sign in again</Link>
      </div>
    </div>
  );
}
