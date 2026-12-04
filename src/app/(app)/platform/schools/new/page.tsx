import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { createSchool } from "@/lib/actions/platform";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { pkr } from "@/lib/format";

export const metadata: Metadata = { title: "Create school · School Pay" };

const ERRORS: Record<string, string> = {
  school_name: "Enter the school’s name (at least 3 characters).", city: "Enter the city.", admin_name: "Enter the principal’s full name.",
  admin_email: "Enter a valid email that is not already used by another account.", plan_id: "Choose an active plan.",
};

export default async function NewSchool({ searchParams }: PageProps<"/platform/schools/new">) {
  await requireUser(["super_admin"]);
  const sp = await searchParams;
  const plans = await sql<{ id: number; name: string; price_monthly: number; max_students: number }[]>`select id, name, price_monthly::float, max_students from subscription_plans where is_active order by price_monthly`;
  const err = typeof sp.error === "string" ? sp.error : "";
  return (
    <>
      <PageHeader title="Create school" subtitle="Provision a new tenant with its own isolated records" />
      {err && <div className="mb-4"><Notice tone="coral">{ERRORS[err] ?? "Check the form and try again."}</Notice></div>}
      <form action={createSchool}>
        <BuilderLayout
          summary={[["Licence", "14-day trial"], ["Campus", "Main campus"], ["Academic year", "Created automatically"]]}
          steps={[{ label: "School, admin and licence", done: false }, { label: "Isolation checks run automatically", done: true }, { label: "Principal sets password from invite link", done: false }]}
          actions={<><ButtonLink href="/platform/schools" variant="secondary">Cancel</ButtonLink><SubmitButton pendingText="Provisioning…">Create school</SubmitButton></>}
        >
          <Card className="p-6">
            <CardHeader title="School" />
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <FormField label="School name" name="school_name" error={err === "school_name" ? ERRORS.school_name : undefined}><Input id="school_name" name="school_name" required minLength={3} maxLength={120} /></FormField>
              <FormField label="City" name="city"><Input id="city" name="city" required maxLength={60} /></FormField>
              <FormField label="Office phone" name="phone"><Input id="phone" name="phone" maxLength={30} placeholder="+92 …" /></FormField>
              <FormField label="Plan" name="plan_id">
                <Select id="plan_id" name="plan_id" required defaultValue={plans[0]?.id}>{plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {pkr(p.price_monthly)}/month · up to {p.max_students} students</option>)}</Select>
              </FormField>
            </div>
          </Card>
          <Card className="p-6">
            <CardHeader title="Principal account" subtitle="Gets the School Admin role. They choose their own password from a one-time link." />
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <FormField label="Full name" name="admin_name"><Input id="admin_name" name="admin_name" required minLength={3} maxLength={80} /></FormField>
              <FormField label="Email" name="admin_email" error={err === "admin_email" ? ERRORS.admin_email : undefined}><Input id="admin_email" name="admin_email" type="email" required /></FormField>
            </div>
          </Card>
        </BuilderLayout>
      </form>
    </>
  );
}
