import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { SubmitButton } from "@/components/ui/submit";
import { checkoutSubscription } from "@/lib/actions/school";
import { getEntitlements, getStorage } from "@/lib/subscription";
import { Meter } from "@/components/ui/bars";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { date, num, pkr } from "@/lib/format";

export const metadata: Metadata = { title: "Subscription · School Pay" };
const ERR: Record<string, string> = { pending: "A plan change is already waiting for settlement.", plan_id: "Choose a plan.", cycle: "Choose monthly or annual billing.", contact: "Enter the billing contact.", method: "Choose a payment method.", terms: "Confirm the subscription terms.", too_small: "That plan allows fewer students than you have enrolled." };

export default async function BillingPage({ searchParams }: PageProps<"/admin/billing">) {
  const user = await requireSchoolUser(["school_admin"]);
  const [ent, storage] = await Promise.all([getEntitlements(user.schoolId), getStorage(user.schoolId)]);
  const sp = await searchParams;
  const [sub] = await sql<{ plan_id: number; plan: string; status: string; renews_on: string; amount: number; billing_cycle: string; students: number; max_students: number }[]>`
    select s.plan_id, p.name as plan, s.status, s.renews_on::text, s.amount::float, s.billing_cycle,
      (select count(*) from students where school_id = ${user.schoolId} and status = 'active')::int as students, p.max_students
    from subscriptions s join subscription_plans p on p.id = s.plan_id where s.school_id = ${user.schoolId}`;
  const plans = await sql<{ id: number; name: string; price: number; max_students: number; max_campuses: number; features: string[] }[]>`
    select id, name, price_monthly::float as price, max_students, max_campuses, features from subscription_plans where is_active order by price_monthly`;
  const invoices = await sql<{ invoice_no: string; period: string; amount: number; status: string; due_on: string; paid_on: string | null; plan_name: string; billing_cycle: string | null; period_start: string | null; period_end: string | null; void_reason: string }[]>`
    select invoice_no, period, amount::float, status, due_on::text, paid_on::text, plan_name, billing_cycle, period_start::text, period_end::text, void_reason from platform_invoices where school_id = ${user.schoolId} order by issued_on desc, id desc limit 12`;
  const [billing] = await sql<{ value: { contact?: string; method?: string } }[]>`select value from school_settings where school_id = ${user.schoolId} and key = 'billing'`;
  const pick = Number(sp.plan) || sub?.plan_id;
  return (
    <>
      <PageHeader title="Subscription checkout" subtitle="Review your school’s plan, billing cycle and invoices" actions={sub && ["expired", "past_due", "cancelled"].includes(sub.status) ? <ButtonLink href="/admin/billing/expired" size="sm" variant="danger">Subscription {sub.status.replace("_", " ")}</ButtonLink> : undefined} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Please check the form."}</Notice></div>}
      {typeof sp.done === "string" && <div className="mb-4"><Notice>Invoice {sp.done} is awaiting settlement. The plan changes after the payment is verified.</Notice></div>}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {plans.map((p) => (
          <Card key={p.id} className={`p-5 ${p.id === sub?.plan_id ? "border-brand" : ""}`}>
            <div className="flex items-center justify-between"><p className="text-[15px] font-bold text-ink">{p.name}</p>{p.id === sub?.plan_id && <Badge>Current</Badge>}</div>
            <p className="mt-2 text-[22px] font-bold text-ink">{pkr(p.price)}<span className="text-[11px] font-normal text-muted"> /month</span></p>
            <p className="text-[11px] text-muted">Up to {num(p.max_students)} students · {p.max_campuses} campus{p.max_campuses === 1 ? "" : "es"}</p>
            <ul className="mt-3 space-y-1 text-[11px] text-ink">{p.features.slice(0, 4).map((f) => <li key={f}>✓ {f}</li>)}</ul>
          </Card>
        ))}
      </div>
      <Card className="mb-4 p-5" aria-label="Plan usage">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[14px] font-bold text-ink">{ent.plan?.name ?? "No plan"} · <StatusBadge status={ent.state === "grace" ? "past_due" : ent.state} label={ent.state === "grace" ? "Grace period" : ent.readOnly ? "Expired (read-only)" : undefined} /></p>
          <p className="text-[12px] text-muted">
            {ent.state === "trial" && ent.daysLeft !== null ? `Trial ends in ${ent.daysLeft} day(s).` : ent.state === "grace" ? `Grace period ends ${ent.graceEndsOn}. Renew to avoid read-only mode.` : ent.readOnly ? "Read-only until renewed. No data has been deleted." : ent.renewsOn ? `Paid until ${ent.renewsOn}.` : ""}
          </p>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-4">
          {([["Students", ent.usage.students, ent.plan?.max_students], ["Staff", ent.usage.staff, ent.plan?.max_staff], ["Campuses", ent.usage.campuses, ent.plan?.max_campuses], ["Storage (MB)", Math.ceil(storage.used), storage.max]] as const).map(([label, used, max]) => (
            <div key={label}>
              <div className="flex justify-between text-[11px] font-bold text-ink"><span>{label}</span><span>{num(used)} / {max == null ? "unlimited" : num(max)}</span></div>
              <Meter value={max ? Math.min(100, (used / max) * 100) : 0} />
            </div>
          ))}
        </div>
      </Card>
      <form action={checkoutSubscription}>
        <BuilderLayout
          summary={[["Current plan", sub?.plan ?? "—"], ["Status", sub ? <StatusBadge key="s" status={sub.status} /> : "—"], ["Renews", sub ? date(sub.renews_on) : "—"], ["Enrolled students", sub ? `${num(sub.students)} / ${num(sub.max_students)}` : "—"]]}
          steps={[{ label: "Choose plan", done: Boolean(sub) }, { label: "Billing cycle", done: Boolean(sub) }, { label: "Confirm terms", done: false }, { label: "Invoice issued", done: Boolean(sp.done) }]}
          actions={<><SubmitButton>Review and confirm checkout</SubmitButton><ButtonLink href="/pricing" variant="secondary">Show approved pricing</ButtonLink></>}
        >
          <Card className="p-6">
            <CardHeader title="Review school subscription details" subtitle="Annual billing gets two months free. The chosen plan takes effect after settlement is recorded." />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Plan" name="plan_id"><Select id="plan_id" name="plan_id" defaultValue={String(pick ?? "")} required>{plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {pkr(p.price)}/month</option>)}</Select></FormField>
              <FormField label="Billing cycle" name="cycle"><Select id="cycle" name="cycle" defaultValue={sub?.billing_cycle ?? "monthly"}><option value="monthly">Monthly</option><option value="yearly">Annual (10× monthly)</option></Select></FormField>
              <FormField label="Billing contact" name="contact"><Input id="contact" name="contact" required defaultValue={billing?.value.contact ?? user.email} placeholder="Name or email" /></FormField>
              <FormField label="Payment method" name="method"><Select id="method" name="method" defaultValue={billing?.value.method ?? "bank_transfer"}><option value="bank_transfer">Bank transfer</option><option value="card">Debit or credit card</option><option value="jazzcash">JazzCash business</option></Select></FormField>
              <label className="flex items-start gap-2 text-[12px] text-ink sm:col-span-2"><input type="checkbox" name="terms" required className="mt-[2px]" /> I confirm the plan and the <a href="/terms" className="font-bold text-brand">subscription terms</a> on behalf of the school.</label>
            </div>
          </Card>
        </BuilderLayout>
      </form>
      <Card className="mt-6 p-6" id="history">
        <CardHeader title="Billing history" subtitle="Invoices from School Pay" />
        <div className="mt-4"><DataTable rows={invoices} rowKey={(r) => r.invoice_no} empty="No invoices yet." columns={[
          { key: "n", header: "Invoice", cell: (r) => <span className="font-bold">{r.invoice_no}</span> },
          { key: "l", header: "Plan", cell: (r) => r.plan_name ? `${r.plan_name}, ${r.billing_cycle === "yearly" ? "annual" : "monthly"}` : "—" },
          { key: "p", header: "Service period", cell: (r) => r.period_start && r.period_end ? `${date(r.period_start)} to ${date(r.period_end)}` : r.status === "void" ? r.void_reason || "—" : ["open", "overdue"].includes(r.status) ? "Starts when paid" : r.period },
          { key: "a", header: "Amount", align: "right", cell: (r) => pkr(r.amount) },
          { key: "d", header: "Due", cell: (r) => date(r.due_on) },
          { key: "s", header: "Status", cell: (r) => <StatusBadge status={r.status === "open" ? "unpaid" : r.status} label={r.status === "paid" && r.paid_on ? `Paid ${date(r.paid_on)}` : undefined} /> },
        ]} /></div>
      </Card>
    </>
  );
}
