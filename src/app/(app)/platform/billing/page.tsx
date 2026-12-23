import type { Metadata } from "next";
import Link from "next/link";
import { BuilderLayout } from "@/components/features/builder";
import { SimpleTable } from "@/components/features/family-page";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { StatCard } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { runBilling, setPlatformInvoice, updateSubscription } from "@/lib/actions/platform";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { date, pkr, todayISO } from "@/lib/format";
import { addDays, listTenants } from "@/lib/queries/platform";
import { ConfirmButton } from "@/components/ui/confirm-button";

export const metadata: Metadata = { title: "Subscriptions & billing · School Pay" };

const ERRORS: Record<string, string> = { settlement_used: "This payment reference has already settled another invoice. Check the bank record.", settlement: "Enter a reference from the verified payment before recording settlement.", subscription: "This school has no subscription to update.", plan_id: "Choose an active plan.", limit: "This school has more active students than that plan allows.", renews_on: "Choose a renewal date.", invoice: "That invoice is already settled." };

export default async function Billing({ searchParams }: PageProps<"/platform/billing">) {
  await requireUser(["super_admin"]);
  const sp = await searchParams;
  const tenants = await listTenants();
  const t = tenants.find((x) => x.id === Number(sp.school)) ?? tenants[0];
  const [plans, invoices, [totals]] = await Promise.all([
    sql<{ id: number; name: string; price_monthly: number; max_students: number }[]>`select id, name, price_monthly::float, max_students from subscription_plans where is_active order by price_monthly`,
    sql<{ id: number; invoice_no: string; period: string; amount: number; status: string; due_on: string; paid_on: string | null; plan_name: string; period_start: string | null; period_end: string | null; settlement_reference: string | null; void_reason: string }[]>`select id, plan_name, period_start::text, period_end::text, settlement_reference, void_reason, invoice_no, period, amount::float, status, due_on::text, paid_on::text from platform_invoices where school_id = ${t.id} order by issued_on desc limit 12`,
    sql<{ open: number; overdue: number; paid_month: number }[]>`select coalesce(sum(amount) filter (where status = 'open'), 0)::float as open, coalesce(sum(amount) filter (where status = 'overdue'), 0)::float as overdue,
      coalesce(sum(amount) filter (where status = 'paid' and date_trunc('month', paid_on) = date_trunc('month', current_date)), 0)::float as paid_month from platform_invoices`,
  ]);
  const [plan] = await sql<{ plan_id: number }[]>`select plan_id from subscriptions where school_id = ${t.id}`;
  const ran = typeof sp.ran === "string" ? sp.ran.split("-") : null;
  const err = typeof sp.error === "string" ? ERRORS[sp.error] : undefined;
  return (
    <>
      <PageHeader title="Subscriptions & billing" subtitle="Review school subscriptions and renewals" actions={<form action={runBilling}><Button size="sm" variant="secondary">Run monthly billing</Button></form>} />
      {ran && <div className="mb-4"><Notice>Billing run complete: {ran[0]} invoice(s) issued, {ran[1]} marked overdue.</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>Subscription updated.</Notice></div>}
      {sp.invoice && <div className="mb-4"><Notice>Invoice marked {String(sp.invoice)}.</Notice></div>}
      {err && <div className="mb-4"><Notice tone="coral">{err}</Notice></div>}
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Collected this month" value={pkr(totals.paid_month, { compact: true })} note="Platform invoices paid" />
        <StatCard label="Open invoices" value={pkr(totals.open, { compact: true })} note="Not yet due" tone="blue" />
        <StatCard label="Overdue" value={pkr(totals.overdue, { compact: true })} note={`${tenants.filter((x) => x.overdue).length} schools`} tone="coral" />
        <StatCard label="Renewing in 30 days" value={tenants.filter((x) => x.renews_on && x.renews_on <= addDays(todayISO(), 30)).length} note="Subscriptions" tone="amber" />
      </div>
      <nav aria-label="Choose school" className="mb-4 flex flex-wrap gap-2">
        {tenants.map((x) => <Link key={x.id} href={`/platform/billing?school=${x.id}`} aria-current={x.id === t.id ? "page" : undefined} className={`inline-flex h-8 items-center rounded-full border px-3 text-[11px] font-bold ${x.id === t.id ? "border-brand bg-brand text-paper" : x.overdue ? "border-coral bg-paper text-ink" : "border-line bg-paper text-ink"}`}>{x.name}</Link>)}
      </nav>
      <form action={updateSubscription.bind(null, t.id)} key={t.id}>
        <BuilderLayout
          summary={[["School", t.name], ["Plan", t.plan ?? "—"], ["Renewal date", t.renews_on ? date(t.renews_on + "T12:00:00") : "—"], ["Billing status", <StatusBadge key="s" status={t.sub_status ?? "inactive"} />]]}
          steps={[{ label: "Invoices", done: !invoices.some((i) => i.status === "overdue") }, { label: "Payment history", done: invoices.some((i) => i.status === "paid") }, { label: "Suspend with confirmation", done: t.status !== "suspended" }, { label: "Upgrade or downgrade", done: false }]}
          actions={<><ButtonLink href={`/platform/schools/${t.id}#license`} variant="secondary">Licence & suspension</ButtonLink><SubmitButton pendingText="Saving…">Update subscription</SubmitButton></>}
        >
          <Card className="p-6">
            <CardHeader title="Details" subtitle={`${t.students} active students · yearly billing uses the plan’s yearly price, or ten months`} />
            <div className="mt-4 grid gap-4 md:grid-cols-3">
              <FormField label="Plan" name="plan_id"><Select id="plan_id" name="plan_id" defaultValue={plan?.plan_id}>{plans.map((p) => <option key={p.id} value={p.id} disabled={p.max_students < t.students}>{p.name} · {pkr(p.price_monthly)}{p.max_students < t.students ? " (too small)" : ""}</option>)}</Select></FormField>
              <FormField label="Billing cycle" name="billing_cycle"><Select id="billing_cycle" name="billing_cycle" defaultValue={t.billing_cycle ?? "monthly"}><option value="monthly">Monthly</option><option value="yearly">Yearly</option></Select></FormField>
              <FormField label="Renewal date" name="renews_on"><Input id="renews_on" name="renews_on" type="date" required defaultValue={t.renews_on ?? ""} /></FormField>
            </div>
          </Card>
          <Card className="p-6">
            <CardHeader title="Invoices" subtitle="Payment history for this school" />
            <div className="mt-4">
              <SimpleTable head={["Invoice", "Period", "Amount", "Due", "Status", ""]} empty="No invoices yet." rows={invoices.map((i) => [
                <span key="n" className="font-bold text-ink">{i.invoice_no}</span>, <span key="p">{i.period_start && i.period_end ? `${i.plan_name ? `${i.plan_name}, ` : ""}${date(i.period_start)} to ${date(i.period_end)}` : i.period}{(i.settlement_reference || i.void_reason) && <span className="block text-[11px] text-muted">{i.settlement_reference ? `Settled by ${i.settlement_reference}` : i.void_reason}</span>}</span>, pkr(i.amount), date(i.due_on + "T12:00:00"), <StatusBadge key="s" status={i.status} label={i.paid_on ? `Paid ${date(i.paid_on + "T12:00:00")}` : undefined} />,
                ["open", "overdue"].includes(i.status) ? <span key="a" className="flex gap-1"><Input name={`settlement_${i.id}`} aria-label={`Settlement reference for ${i.invoice_no}`} placeholder="Verified payment reference" maxLength={120} /><Button size="sm" variant="secondary" formAction={setPlatformInvoice.bind(null, i.id, "paid")} formNoValidate>Record settlement</Button><ConfirmButton formAction={setPlatformInvoice.bind(null, i.id, "void")} title={`Void invoice ${i.invoice_no}?`} body="The school will no longer owe this invoice." confirmLabel="Void invoice">Void</ConfirmButton></span> : "",
              ])} />
            </div>
          </Card>
        </BuilderLayout>
      </form>
    </>
  );
}
