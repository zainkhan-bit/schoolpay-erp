import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { WizardSteps } from "@/components/features/payment-wizard";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { createAccount } from "@/lib/actions/payment-accounts";
import { requireSchoolUser } from "@/lib/auth";
import { CATALOGUE } from "@/lib/payment-accounts-core";
import { requirePermission } from "@/lib/permissions";

export const metadata: Metadata = { title: "Add payment method · School Pay" };
const ERR: Record<string, string> = { method: "Choose a payment method.", many: "This school already has 20 payment methods. Delete a draft first." };

export default async function NewMethod({ searchParams }: PageProps<"/accountant/gateways/new">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  await requirePermission(user, "settings.manage");
  const { error } = await searchParams;
  return (
    <>
      <PageHeader title="Add payment method" subtitle="Step 1 of 5: choose how families will pay" />
      <WizardSteps current="method" />
      {typeof error === "string" && ERR[error] && <div className="mb-4"><Notice tone="coral">{ERR[error]}</Notice></div>}
      <form action={createAccount} className="space-y-6">
        {(["Manual transfer", "Automatic checkout"] as const).map((group) => (
          <Card key={group} className="p-6">
            <CardHeader title={group} subtitle={group === "Manual transfer" ? "No contract needed. Staff confirm every payment by hand." : "Needs a merchant agreement with the provider. Payments confirm by themselves."} />
            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {CATALOGUE.filter((c) => c.group === group).map((c) => (
                <label key={c.key} className="flex cursor-pointer items-start gap-3 rounded-12 border border-line p-4 has-[:checked]:border-brand has-[:checked]:bg-mint/40">
                  <input type="radio" name="method" value={c.key} required className="mt-[3px]" />
                  <span><span className="block text-[14px] font-bold text-ink">{c.name}</span><span className="mt-1 block text-[12px] text-muted">{c.text}</span></span>
                </label>
              ))}
            </div>
          </Card>
        ))}
        <div className="flex gap-2"><SubmitButton>Continue</SubmitButton><ButtonLink href="/accountant/gateways" variant="secondary">Cancel</ButtonLink></div>
      </form>
    </>
  );
}
