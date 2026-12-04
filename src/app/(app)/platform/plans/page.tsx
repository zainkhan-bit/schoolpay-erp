import type { Metadata } from "next";
import Link from "next/link";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { savePlan } from "@/lib/actions/platform";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { num, pkr } from "@/lib/format";

export const metadata: Metadata = { title: "Subscription plans · School Pay" };

const ERRORS: Record<string, string> = { name: "Plan names must be 2–40 characters and unique.", price_monthly: "Enter a monthly price of 0 or more.", max_students: "Student limit must be at least 10.", max_campuses: "Allow at least 1 campus.", in_use: "Schools are on this plan, so it can’t be hidden. Move them to another plan first." };

export default async function Plans({ searchParams }: PageProps<"/platform/plans">) {
  await requireUser(["super_admin"]);
  const sp = await searchParams;
  const plans = await sql<{ id: number; name: string; price_monthly: number; max_students: number; max_campuses: number; features: string[]; is_active: boolean; schools: number }[]>`
    select p.id, p.name, p.price_monthly::float, p.max_students, p.max_campuses, p.features, p.is_active,
      (select count(*) from subscriptions s where s.plan_id = p.id and s.status in ('active','trial','past_due'))::int as schools
    from subscription_plans p order by p.price_monthly`;
  const edit = sp.new ? null : plans.find((p) => p.id === Number(sp.edit)) ?? plans[0];
  const err = typeof sp.error === "string" ? ERRORS[sp.error] ?? "Check the form." : undefined;
  return (
    <>
      <PageHeader title="Subscription plans" subtitle="Manage pricing and feature entitlements" actions={<ButtonLink size="sm" variant="secondary" href="/platform/plans?new=1">New plan</ButtonLink>} />
      {sp.saved && <div className="mb-4"><Notice>Plan saved. New prices apply from each school’s next invoice.</Notice></div>}
      {err && <div className="mb-4"><Notice tone="coral">{err}</Notice></div>}
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {plans.map((p) => (
          <Link key={p.id} href={`/platform/plans?edit=${p.id}`} aria-current={edit?.id === p.id ? "true" : undefined} className={`rounded-16 border bg-paper p-5 shadow-card ${edit?.id === p.id ? "border-brand" : "border-line hover:border-brand"}`}>
            <div className="flex items-center justify-between"><p className="text-[14px] font-bold text-ink">{p.name}</p>{!p.is_active && <Badge tone="gray">Hidden</Badge>}</div>
            <p className="mt-2 text-[20px] font-bold text-ink">{pkr(p.price_monthly)} <span className="text-[11px] font-normal text-muted">/ month</span></p>
            <p className="mt-1 text-[11px] text-muted">Up to {num(p.max_students)} students · {p.max_campuses} campus{p.max_campuses > 1 ? "es" : ""} · {p.schools} school{p.schools === 1 ? "" : "s"}</p>
          </Link>
        ))}
      </div>
      <form action={savePlan.bind(null, edit?.id ?? null)} key={edit?.id ?? "new"}>
        <BuilderLayout
          summary={[["Billing cycle", "Monthly · yearly at 10% off"], ["Trial duration", "14 days"], ["Schools on plan", edit?.schools ?? 0]]}
          steps={[{ label: "Student limits", done: !!edit }, { label: "Feature grants", done: !!edit?.features.length }, { label: "Trial duration", done: true }, { label: "Publish changes", done: false }]}
          actions={<><ButtonLink href="/platform/plans" variant="secondary">Cancel</ButtonLink><SubmitButton pendingText="Saving…">{edit ? "Save plan" : "Create plan"}</SubmitButton></>}
        >
          <Card className="p-6">
            <CardHeader title={edit ? `Edit ${edit.name}` : "New plan"} subtitle="Changes are recorded in the audit log." />
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <FormField label="Plan name" name="name"><Input id="name" name="name" required defaultValue={edit?.name} maxLength={40} /></FormField>
              <FormField label="Price per month (PKR)" name="price_monthly"><Input id="price_monthly" name="price_monthly" type="number" min={0} step="1" required defaultValue={edit?.price_monthly} /></FormField>
              <FormField label="Student limit" name="max_students"><Input id="max_students" name="max_students" type="number" min={10} required defaultValue={edit?.max_students} /></FormField>
              <FormField label="Campus limit" name="max_campuses"><Input id="max_campuses" name="max_campuses" type="number" min={1} required defaultValue={edit?.max_campuses ?? 1} /></FormField>
              <FormField label="Features (one per line)" name="features" className="md:col-span-2"><Textarea id="features" name="features" rows={5} defaultValue={edit?.features.join("\n")} /></FormField>
              <label className="flex items-center gap-2 text-[12px] font-bold text-ink"><input type="checkbox" name="is_active" defaultChecked={edit?.is_active ?? true} className="size-4" /> Offered to new schools</label>
            </div>
          </Card>
        </BuilderLayout>
      </form>
    </>
  );
}
