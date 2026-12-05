"use client";

import { ActionForm } from "@/components/ui/action-form";
import { useActionState } from "react";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import type { EmployeeFormState } from "@/lib/actions/hr";

export function EmployeeForm({
  action, defaults = {}, departments, hasLogin = false, cancelHref,
}: {
  action: (s: EmployeeFormState, f: FormData) => Promise<EmployeeFormState>;
  defaults?: Partial<Record<string, string | number | boolean | null>>;
  departments: string[];
  hasLogin?: boolean;
  cancelHref: string;
}) {
  const [state, formAction] = useActionState(action, undefined);
  const e = state?.errors ?? {};
  const v = (k: string) => String(defaults[k] ?? "");
  return (
    <ActionForm action={formAction} draftKey={defaults.name ? undefined : "employee-new"} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]" noValidate>
      <Card className="p-6">
        {state?.message && <div className="mb-4"><Notice tone="coral">{state.message}</Notice></div>}
        <CardTitle>Employee details</CardTitle>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <FormField label="Full name" name="name" error={e.name} className="sm:col-span-2"><Input id="name" name="name" defaultValue={v("name")} required /></FormField>
          <FormField label="Designation" name="designation" error={e.designation}><Input id="designation" name="designation" defaultValue={v("designation")} placeholder="Teacher" required /></FormField>
          <FormField label="Department" name="department" error={e.department}>
            <Input id="department" name="department" list="departments" defaultValue={v("department")} required />
            <datalist id="departments">{departments.map((d) => <option key={d} value={d} />)}</datalist>
          </FormField>
          <FormField label="Phone" name="phone" error={e.phone}><Input id="phone" name="phone" defaultValue={v("phone")} placeholder="+92 300 1234567" /></FormField>
          <FormField label="Email" name="email" error={e.email}><Input id="email" name="email" type="email" defaultValue={v("email")} /></FormField>
          <FormField label="CNIC" name="cnic" error={e.cnic}><Input id="cnic" name="cnic" defaultValue={v("cnic")} placeholder="35202-1234567-1" /></FormField>
          <FormField label="Joining date" name="joined_on" error={e.joined_on}><Input id="joined_on" name="joined_on" type="date" defaultValue={v("joined_on")} required /></FormField>
        </div>
      </Card>
      <div className="space-y-6">
        <Card className="p-6">
          <CardTitle>Salary & status</CardTitle>
          <div className="mt-4 space-y-4">
            <FormField label="Basic salary (PKR)" name="basic_salary" error={e.basic_salary}><Input id="basic_salary" name="basic_salary" type="number" min={0} defaultValue={v("basic_salary") || "60000"} /></FormField>
            <FormField label="Allowances (PKR)" name="allowances" error={e.allowances}><Input id="allowances" name="allowances" type="number" min={0} defaultValue={v("allowances") || "9000"} /></FormField>
            <FormField label="Status" name="status"><Select id="status" name="status" defaultValue={v("status") || "active"}><option value="active">Active</option><option value="on_leave">On leave</option><option value="resigned">Resigned</option></Select></FormField>
            {!hasLogin && (
              <FormField label="Create login" name="account_role" hint="Uses the email above" error={e.account_role}>
                <Select id="account_role" name="account_role" defaultValue="">
                  <option value="">No login</option><option value="teacher">Teacher</option><option value="accountant">Accountant</option><option value="hr_officer">HR officer</option><option value="librarian">Librarian</option><option value="transport_manager">Transport manager</option>
                </Select>
              </FormField>
            )}
          </div>
        </Card>
        <div className="flex gap-3"><SubmitButton pendingText="Saving…" className="flex-1">Save employee</SubmitButton><ButtonLink href={cancelHref} variant="secondary">Cancel</ButtonLink></div>
      </div>
    </ActionForm>
  );
}
