import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, FieldGrid } from "@/components/ui/field";
import { Notice } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { date, pkr } from "@/lib/format";

export const metadata: Metadata = { title: "Subscription expired · School Pay" };

export default async function ExpiredPage() {
  const user = await requireSchoolUser(["school_admin"]);
  const [s] = await sql<{ plan: string; status: string; renews_on: string; amount: number; open: number; contact: string | null }[]>`
    select p.name as plan, s.status, s.renews_on::text, s.amount::float,
      coalesce((select sum(amount) from platform_invoices where school_id = ${user.schoolId} and status in ('open','overdue')), 0)::float as open,
      (select value->>'contact' from school_settings where school_id = ${user.schoolId} and key = 'billing') as contact
    from subscriptions s join subscription_plans p on p.id = s.plan_id where s.school_id = ${user.schoolId}`;
  const lapsed = s && ["expired", "past_due", "cancelled"].includes(s.status);
  return (
    <>
      <PageHeader title="Subscription expired" subtitle="Restore school access or contact support" />
      {!lapsed && <div className="mb-4"><Notice>Your subscription is active. This page shows what happens if it lapses.</Notice></div>}
      <Card className="max-w-[760px] p-6">
        <CardHeader title={lapsed ? "Your school’s access is limited" : "Subscription status"} subtitle="Records are kept safe. Nothing is deleted while you renew." />
        <div className="mt-4">
          <FieldGrid>
            <Field label="Account status" value={s ? <StatusBadge status={s.status} /> : "—"} />
            <Field label="Plan" value={s?.plan} />
            <Field label={lapsed ? "Expired on" : "Renews on"} value={s ? date(s.renews_on) : "—"} />
            <Field label="Outstanding invoices" value={pkr(s?.open ?? 0)} />
            <Field label="Billing contact" value={s?.contact ?? "School billing administrator"} />
            <Field label="Access" value={lapsed ? "Read-only for staff; parents can still pay fees" : "Full access"} />
          </FieldGrid>
        </div>
        <div className="mt-6 flex flex-wrap gap-2">
          <ButtonLink href="/admin/billing">Review renewal</ButtonLink>
          <ButtonLink href="/admin/billing#history" variant="secondary">View billing history</ButtonLink>
          <ButtonLink href="/support/new?category=billing" variant="secondary">Contact support</ButtonLink>
        </div>
      </Card>
    </>
  );
}
