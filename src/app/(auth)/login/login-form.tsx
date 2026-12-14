"use client";

import { ActionForm } from "@/components/ui/action-form";
import { useActionState, useState } from "react";
import { FormField, Input } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { login, type FormState } from "../actions";

const demo = [
  ["School admin", "admin@cedar.edu.pk"],
  ["Teacher", "teacher@cedar.edu.pk"],
  ["Accountant", "accounts@cedar.edu.pk"],
  ["Parent", "parent@cedar.edu.pk"],
  ["Student", "student@cedar.edu.pk"],
  ["HR officer", "hr@cedar.edu.pk"],
  ["Librarian", "library@cedar.edu.pk"],
  ["Transport", "transport@cedar.edu.pk"],
  ["Super admin (MFA)", "super@schoolpay.pk"],
] as const;

export function LoginForm({ next, showDemo }: { next?: string; showDemo: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(login, undefined);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  return (
    <>
      <ActionForm action={action} className="flex flex-col gap-4" noValidate>
        <input type="hidden" name="next" value={next ?? ""} />
        <FormField label="Email or student ID" name="email" error={state?.fieldErrors?.email} hint="Your email, school email (e.g. 26000017@students.yourschool.edu.pk) or SchoolPay student ID">
          <Input id="email" name="email" type="text" inputMode="email" autoCapitalize="none" spellCheck={false} autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!state?.fieldErrors?.email} />
        </FormField>
        <FormField label="Password" name="password" error={state?.fieldErrors?.password}>
          <Input id="password" name="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!state?.fieldErrors?.password} />
        </FormField>
        <SubmitButton pendingText="Signing in…" className="mt-2">Sign in</SubmitButton>
      </ActionForm>
      {showDemo && (
        <div className="mt-6 rounded-12 bg-canvas p-4">
          <p className="text-[10px] font-bold text-muted uppercase">Demo accounts · password SchoolPay#2026</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {demo.map(([label, mail]) => (
              <button
                key={mail}
                type="button"
                onClick={() => {
                  setEmail(mail);
                  setPassword("SchoolPay#2026");
                }}
                className="rounded-full border border-line bg-paper px-3 py-[6px] text-[11px] font-bold text-ink hover:border-brand hover:text-brand"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
