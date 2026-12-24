"use client";

import { useActionState } from "react";
import { FormField, Input, Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import type { HelpState } from "@/lib/actions/recovery";

export type HelpTexts = Record<"password" | "button" | "working" | "ready" | "scan" | "orOpen" | "again" | "qr", string>;
/** Asks for the guardian's own password, then shows the link for the child. The texts come from the page, in the family's language. */
export function RecoveryHelp({ action: make, text }: { action: (state: HelpState, form: FormData) => Promise<HelpState>; text: HelpTexts }) {
  const [state, action] = useActionState<HelpState, FormData>(make, undefined);
  return (
    <div className="flex flex-col gap-4">
      {state?.link && (
        <div className="flex flex-col gap-3" data-testid="recovery">
          <Notice>{text.ready}</Notice>
          <p className="text-[13px] text-ink">{text.scan}</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={state.qr} alt={text.qr} width={220} height={220} className="rounded-12 border border-line" />
          <p className="text-[12px] text-muted">{text.orOpen}</p>
          <a dir="ltr" href={state.link} className="rounded-12 bg-canvas p-3 font-mono text-[12px] break-all text-brand underline">{state.link}</a>
        </div>
      )}
      <form action={action} className="flex flex-col gap-4">
        {state?.error && !state.wrongPassword && <Notice tone="coral">{state.error}</Notice>}
        <FormField label={text.password} name="password" error={state?.wrongPassword ? state.error : undefined}>
          <Input id="password" name="password" type="password" autoComplete="current-password" aria-invalid={state?.wrongPassword} required />
        </FormField>
        <div><SubmitButton variant={state?.link ? "secondary" : undefined} pendingText={text.working}>{state?.link ? text.again : text.button}</SubmitButton></div>
      </form>
    </div>
  );
}
