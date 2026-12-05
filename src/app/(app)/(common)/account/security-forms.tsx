"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { FormField, Input, Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { confirmAuthenticator, disableAuthenticator, regenerateBackupCodes, type CodesState } from "./security-actions";

export function BackupCodeList({ codes }: { codes: string[] }) {
  const text = `School Pay backup codes\nEach code works once.\n\n${codes.join("\n")}\n`;
  return (
    <div className="flex flex-col gap-3">
      <Notice tone="amber">Save these backup codes now. Each one works once if you lose your phone. They will not be shown again.</Notice>
      <ul aria-label="Backup codes" className="grid grid-cols-2 gap-2 rounded-12 bg-canvas p-4 font-mono text-[14px] font-bold text-ink">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={() => navigator.clipboard?.writeText(text)}>Copy codes</Button>
        <a className="inline-flex h-8 items-center rounded-12 border border-line bg-paper px-3 text-[11px] font-bold text-ink hover:border-brand" href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`} download="school-pay-backup-codes.txt">Download</a>
      </div>
    </div>
  );
}

export function ConfirmAuthenticatorForm() {
  const [state, action] = useActionState<CodesState, FormData>(confirmAuthenticator, undefined);
  if (state?.codes)
    return (
      <div className="flex flex-col gap-4">
        <Notice>Authenticator app is on. Next time you sign in, enter the code from the app.</Notice>
        <BackupCodeList codes={state.codes} />
        <Link href="/account#security" className="text-[12px] font-bold text-brand hover:underline">I saved my codes, back to my account</Link>
      </div>
    );
  return (
    <form action={action} className="flex flex-col gap-4">
      {state?.error && <Notice tone="coral">{state.error}</Notice>}
      <FormField label="6-digit code from the app" name="code">
        <Input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="123456" required className="tracking-[0.4em]" />
      </FormField>
      <SubmitButton pendingText="Checking…">Turn on authenticator app</SubmitButton>
    </form>
  );
}

export function PasswordConfirmForm({ kind }: { kind: "disable" | "regenerate" }) {
  const [state, action] = useActionState<CodesState, FormData>(kind === "disable" ? disableAuthenticator : regenerateBackupCodes, undefined);
  if (state?.codes) return <BackupCodeList codes={state.codes} />;
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      {state?.error && <div className="w-full"><Notice tone="coral">{state.error}</Notice></div>}
      <FormField label="Confirm with your password" name={`pw-${kind}`}>
        <Input id={`pw-${kind}`} name="password" type="password" autoComplete="current-password" required />
      </FormField>
      <SubmitButton size="sm" variant={kind === "disable" ? "danger" : "secondary"} pendingText="Working…">
        {kind === "disable" ? "Turn off authenticator" : "Make new backup codes"}
      </SubmitButton>
    </form>
  );
}
