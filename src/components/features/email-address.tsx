"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { FormField, Input, Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { cancelEmail, resendEmailLink, saveEmail, type EmailState } from "@/lib/actions/personal-email";

function Answer({ state }: { state: EmailState }) {
  return (
    <>
      {state?.error && !state.field && <Notice tone="coral">{state.error}</Notice>}
      {state?.ok && <Notice>{state.ok}</Notice>}
      {state?.devLink && <Notice tone="blue">Demo mode: email is not connected. <Link href={state.devLink} prefetch={false} className="underline">Open the confirmation link</Link>.</Notice>}
    </>
  );
}

/** Add or change a personal email or school mailbox. */
export function EmailForm({ kind, label, summary, open, placeholder }: { kind: "personal" | "mailbox"; label: string; summary: string; open: boolean; placeholder: string }) {
  const [state, action] = useActionState<EmailState, FormData>(saveEmail, undefined);
  // The answer stays outside the part that folds away once an address is waiting.
  return (
    <div className="mt-4 flex flex-col gap-3">
    <Answer state={state} />
    <details className="rounded-12 bg-canvas p-4" open={open}>
    <summary className="text-[12px] font-bold text-brand">{summary}</summary>
    <ActionForm action={action} className="mt-4 grid gap-4 sm:grid-cols-2" noValidate>
      <input type="hidden" name="kind" value={kind} />
      <FormField label={label} name={`${kind}-address`} error={state?.field === "address" ? state.error : undefined}>
        <Input id={`${kind}-address`} name="address" type="email" inputMode="email" autoCapitalize="none" autoComplete="email" placeholder={placeholder} aria-invalid={state?.field === "address"} required />
      </FormField>
      <FormField label="Your School Pay password" name={`${kind}-password`} error={state?.field === "password" ? state.error : undefined}>
        <Input id={`${kind}-password`} name="password" type="password" autoComplete="current-password" aria-invalid={state?.field === "password"} required />
      </FormField>
      <div className="col-span-full flex justify-end"><SubmitButton size="sm" pendingText="Sending…">Send confirmation link</SubmitButton></div>
    </ActionForm>
    </details>
    </div>
  );
}

/** Below an address that is still waiting for its link. */
export function PendingEmail({ kind }: { kind: "personal" | "mailbox" }) {
  const [state, action] = useActionState<EmailState, FormData>(resendEmailLink, undefined);
  return (
    <div className="mt-3 flex flex-col gap-3">
      <Answer state={state} />
      <p className="text-[12px] text-muted">Open the link in that mailbox to confirm it. If nothing arrives, look in the spam folder and check the spelling. An address that belongs to another account can’t be used.</p>
      <div className="flex flex-wrap gap-2">
        <form action={action}><input type="hidden" name="kind" value={kind} /><SubmitButton size="sm" variant="secondary" pendingText="Sending…">Send the link again</SubmitButton></form>
        <form action={cancelEmail}><input type="hidden" name="kind" value={kind} /><SubmitButton size="sm" variant="ghost" pendingText="Cancelling…">Don’t use this address</SubmitButton></form>
      </div>
    </div>
  );
}
