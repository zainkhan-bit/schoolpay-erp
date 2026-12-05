"use client";

import { ActionForm } from "@/components/ui/action-form";
import Link from "next/link";
import { useActionState } from "react";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { registerSchool, type FormState } from "../actions";

export function RegisterForm({ plans, defaultPlan }: { plans: { id: number; name: string; price: number }[]; defaultPlan?: number }) {
  const [state, action] = useActionState<FormState, FormData>(registerSchool, undefined);
  const e = state?.fieldErrors ?? {};
  return (
    <ActionForm action={action} draftKey="school-signup" className="grid gap-4 sm:grid-cols-2" noValidate>
      {state?.error && (
        <div className="sm:col-span-2">
          <Notice tone="coral">{state.error}</Notice>
        </div>
      )}
      <FormField label="School name" name="school_name" error={e.school_name} className="sm:col-span-2">
        <Input id="school_name" name="school_name" placeholder="Cedar School" required />
      </FormField>
      <FormField label="Administrator name" name="contact_name" error={e.contact_name}>
        <Input id="contact_name" name="contact_name" required />
      </FormField>
      <FormField label="Contact email" name="email" error={e.email}>
        <Input id="email" name="email" type="email" placeholder="office@school.edu.pk" required />
      </FormField>
      <FormField label="Phone" name="phone" error={e.phone}>
        <Input id="phone" name="phone" type="tel" placeholder="+92 300 1234567" required />
      </FormField>
      <FormField label="City" name="city" error={e.city}>
        <Input id="city" name="city" placeholder="Islamabad" required />
      </FormField>
      <FormField label="Student count" name="students_estimate" error={e.students_estimate}>
        <Input id="students_estimate" name="students_estimate" type="number" min={1} placeholder="750" required />
      </FormField>
      <FormField label="Plan" name="plan_id">
        <Select id="plan_id" name="plan_id" defaultValue={defaultPlan}>
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · PKR {p.price.toLocaleString()}/month
            </option>
          ))}
        </Select>
      </FormField>
      <div className="sm:col-span-2">
        <label className="flex items-start gap-2 text-[12px] text-ink">
          <input type="checkbox" name="terms" className="mt-[2px] size-4 accent-[var(--color-brand)]" />
          <span>
            I accept the <Link href="/terms" className="font-bold text-brand underline">terms</Link> and{" "}
            <Link href="/privacy" className="font-bold text-brand underline">privacy policy</Link>.
          </span>
        </label>
        {e.terms && <p className="mt-1 text-[11px] font-bold text-[#a23b22]">{e.terms[0]}</p>}
      </div>
      <div className="sm:col-span-2">
        <SubmitButton pendingText="Submitting…">Submit request</SubmitButton>
      </div>
    </ActionForm>
  );
}
