"use client";

import { ActionForm } from "@/components/ui/action-form";
import { useActionState } from "react";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import type { StudentFormState } from "@/app/(app)/admin/students/actions";

type Defaults = Partial<Record<string, string | number | null>>;

export function StudentForm({
  action,
  sections,
  defaults = {},
  editing = false,
  cancelHref,
}: {
  action: (state: StudentFormState, form: FormData) => Promise<StudentFormState>;
  sections: { id: number; label: string }[];
  defaults?: Defaults;
  editing?: boolean;
  cancelHref: string;
}) {
  const [state, formAction] = useActionState(action, undefined);
  const e = state?.fieldErrors ?? {};
  const v = (k: string) => (defaults[k] ?? "") as string;
  return (
    <ActionForm action={formAction} draftKey={editing ? undefined : "student-new"} className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]" noValidate>
      <Card className="p-6">
        {state?.error && <div className="mb-4"><Notice tone="coral">{state.error}</Notice></div>}
        <CardTitle>Student details</CardTitle>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <FormField label="Full name" name="full_name" error={e.full_name} className="sm:col-span-2">
            <Input id="full_name" name="full_name" defaultValue={v("full_name")} required minLength={3} />
          </FormField>
          <FormField label="Gender" name="gender" error={e.gender}>
            <Select id="gender" name="gender" defaultValue={v("gender") || "female"}>
              <option value="female">Female</option>
              <option value="male">Male</option>
            </Select>
          </FormField>
          <FormField label="Date of birth" name="date_of_birth" error={e.date_of_birth}>
            <Input id="date_of_birth" name="date_of_birth" type="date" defaultValue={v("date_of_birth")} required />
          </FormField>
          <FormField label="Class & section" name="section_id" error={e.section_id}>
            <Select id="section_id" name="section_id" defaultValue={v("section_id")} required>
              <option value="">Choose…</option>
              {sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </Select>
          </FormField>
          <FormField label="Blood group" name="blood_group" error={e.blood_group}>
            <Select id="blood_group" name="blood_group" defaultValue={v("blood_group")}>
              <option value="">Unknown</option>
              {["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"].map((b) => <option key={b}>{b}</option>)}
            </Select>
          </FormField>
          {!editing && (
            <FormField label="Existing SchoolPay ID" name="schoolpay_id" error={e.schoolpay_id} className="sm:col-span-2" hint="(optional, for students transferring from another SchoolPay school)">
              <Input id="schoolpay_id" name="schoolpay_id" inputMode="numeric" pattern="[0-9]{8,12}" placeholder="e.g. 24011989" />
            </FormField>
          )}
          <FormField label="Address" name="address" error={e.address} className="sm:col-span-2">
            <Input id="address" name="address" defaultValue={v("address")} />
          </FormField>
          {editing && (
            <FormField label="Status" name="status" error={e.status} hint="(promotion, transfer or graduation)">
              <Select id="status" name="status" defaultValue={v("status") || "active"}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="transferred">Transferred out</option>
                <option value="graduated">Graduated</option>
              </Select>
            </FormField>
          )}
        </div>
        <CardTitle className="mt-8">Guardian</CardTitle>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <FormField label="Guardian name" name="guardian_name" error={e.guardian_name}>
            <Input id="guardian_name" name="guardian_name" defaultValue={v("guardian_name")} required minLength={3} />
          </FormField>
          <FormField label="Relationship" name="guardian_relationship" error={e.guardian_relationship}>
            <Select id="guardian_relationship" name="guardian_relationship" defaultValue={v("guardian_relationship") || "Father"}>
              <option>Father</option>
              <option>Mother</option>
              <option>Guardian</option>
            </Select>
          </FormField>
          <FormField label="Phone" name="guardian_phone" error={e.guardian_phone}>
            <Input id="guardian_phone" name="guardian_phone" type="tel" defaultValue={v("guardian_phone")} placeholder="+92 300 1234567" required pattern="\+?[0-9 \-]{10,16}" title="Enter a phone number like +92 300 1234567." />
          </FormField>
          <FormField label="Email" name="guardian_email" error={e.guardian_email}>
            <Input id="guardian_email" name="guardian_email" type="email" defaultValue={v("guardian_email")} />
          </FormField>
          <FormField label="CNIC" name="guardian_cnic" error={e.guardian_cnic}>
            <Input id="guardian_cnic" name="guardian_cnic" defaultValue={v("guardian_cnic")} placeholder="35202-1234567-1" pattern="\d{5}-\d{7}-\d" title="Use the format 35202-1234567-1." inputMode="numeric" />
          </FormField>
        </div>
      </Card>
      <Card className="h-fit p-6">
        <CardTitle>Review &amp; save</CardTitle>
        <ol className="mt-4 flex flex-col gap-3 text-[12px] font-bold text-ink">
          <li>1 · Required fields completed</li>
          <li>2 · {editing ? "Changes recorded in the audit log" : "Admission number assigned automatically"}</li>
          <li>3 · {editing ? "Guardian contact updated for siblings" : "Existing guardian reused when the phone matches"}</li>
        </ol>
        <div className="mt-6 flex flex-col gap-2">
          <SubmitButton>{editing ? "Save changes" : "Add student"}</SubmitButton>
          <ButtonLink href={cancelHref} variant="secondary">Cancel</ButtonLink>
        </div>
      </Card>
    </ActionForm>
  );
}
