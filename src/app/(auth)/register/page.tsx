import type { Metadata } from "next";
import { AuthShell } from "@/components/shell/auth-shell";
import { ButtonLink } from "@/components/ui/button";
import { Notice } from "@/components/ui/form";
import { asPublic, sql } from "@/lib/db";
import { RegisterForm } from "./register-form";

export const metadata: Metadata = { title: "Register a school · School Pay" };

export default async function RegisterPage({ searchParams }: PageProps<"/register">) {
  const sp = await searchParams;
  const submitted = sp.submitted;
  const plans = await asPublic(() => sql<{ id: number; name: string; price: number }[]>`
    select id, name, price_monthly as price from subscription_plans where is_active order by price_monthly`);
  return (
    <AuthShell
      title="School registration"
      subtitle="Request a new school workspace"
      active="/register"
      checklist={["Verify email", "Review school request", "Accept terms"]}
    >
      {submitted ? (
        <div className="flex flex-col gap-4">
          <Notice>Thank you. Your request has been sent to the School Pay team, who usually reply within one working day.</Notice>
          <ButtonLink href="/" variant="secondary" className="w-fit">Back to the website</ButtonLink>
        </div>
      ) : (
        <RegisterForm plans={plans} defaultPlan={plans.find((p) => p.id === Number(sp.plan))?.id ?? plans[1]?.id ?? plans[0]?.id} />
      )}
    </AuthShell>
  );
}
