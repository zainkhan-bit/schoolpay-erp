import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { decideRefund, reconcilePayments } from "@/lib/actions/finance";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dateTime, pkr } from "@/lib/format";
import { listOnline, parseRecon } from "./query";

export const metadata: Metadata = { title: "Payment reconciliation · School Pay" };

export default async function Reconciliation({ searchParams }: PageProps<"/accountant/reconciliation">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const sp = await searchParams;
  const f = parseRecon(sp);
  const q0 = listOnline(user.schoolId, f);
  const q1 = sql<{ provider: string }[]>`select provider from payment_gateways where school_id = ${user.schoolId} order by provider`;
  const q2 = sql<{ matched: number; pending: number; unmatched: number }[]>`
    select count(*) filter (where reconciled)::int as matched, count(*) filter (where not reconciled and status = 'completed')::int as pending, count(*) filter (where invoice_id is null and status = 'completed')::int as unmatched
    from payments where school_id = ${user.schoolId} and method = 'online'`;
  const q3 = sql<{ id: number; amount: number; reason: string; receipt_no: string; full_name: string; created_at: string }[]>`
    select r.id, r.amount::float, r.reason, p.receipt_no, s.full_name, r.created_at::text from refunds r join payments p on p.id = r.payment_id join students s on s.id = p.student_id
    where r.school_id = ${user.schoolId} and r.status = 'pending' order by r.created_at`;
  const unresolved = sql<{ reference: string; provider_reference: string | null; status: string; gateway: string; amount: number; invoice_no: string; created_at: string }[]>`
    select w.reference, w.provider_reference, w.status, p.gateway, p.amount::float, i.invoice_no, p.created_at::text
    from live_wallet_orders w join payment_intents p on p.id = w.intent_id join invoices i on i.id = w.invoice_id
    where w.school_id = ${user.schoolId} and w.status in ('pending', 'review')
    order by w.status = 'review' desc, p.created_at desc limit 100`;
  const [rows, providers, [c], refunds, walletOrders] = await Promise.all([q0, q1, q2, q3, unresolved]);
  const qs = new URLSearchParams({ range: f.range, provider: f.provider, state: f.state, q: f.q }).toString();
  const back = `/accountant/reconciliation?${qs}`;
  const total = rows.filter((r) => !r.reconciled).reduce((a, r) => a + r.amount, 0);
  return (
    <>
      <PageHeader title="Payment reconciliation" subtitle="Match provider transactions to invoices" actions={<ButtonLink href="/accountant/reconciliation/import">Import bank statement</ButtonLink>} />
      {sp.reconciled && <div className="mb-4"><Notice>{sp.reconciled} payment(s) marked as matched with the provider statement.</Notice></div>}
      {sp.error === "select" && <div className="mb-4"><Notice tone="coral">Select at least one transaction.</Notice></div>}
      {sp.error === "own_refund" && <div className="mb-4"><Notice tone="coral">You requested this refund, so another accountant or the administrator must approve it.</Notice></div>}
      {sp.refund && <div className="mb-4"><Notice>Refund {sp.refund === "approved" ? "approved and posted" : "rejected"}.</Notice></div>}
      {walletOrders.length > 0 && <Card className="mb-6 p-6">
        <CardHeader title="Wallet payments awaiting confirmation" subtitle="Use the order reference to look up each payment in the provider portal." />
        <ul className="mt-4 divide-y divide-line">
          {walletOrders.map(order => <li key={order.reference} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
            <div><p className="font-bold">{order.gateway} · {order.reference}</p>
              <p className="text-muted">{order.invoice_no} · {pkr(order.amount)} · {dateTime(order.created_at)}</p>
              {order.provider_reference && <p className="text-muted">Provider reference {order.provider_reference}</p>}</div>
            <Badge tone={order.status === "review" ? "coral" : "amber"}>{order.status === "review" ? "Needs review" : "Pending"}</Badge>
          </li>)}
        </ul>
      </Card>}
      <form method="get" action="/accountant/reconciliation" className="mb-6">
        <Card className="p-6">
          <CardHeader title="Filters" />
          <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <FormField label="Date range" name="range"><Select id="range" name="range" defaultValue={f.range}><option value="today">Today</option><option value="week">This week</option><option value="month">This month</option></Select></FormField>
            <FormField label="Provider" name="provider"><Select id="provider" name="provider" defaultValue={f.provider}><option value="all">All</option>{providers.map((p) => <option key={p.provider}>{p.provider}</option>)}</Select></FormField>
            <FormField label="Transaction status" name="state"><Select id="state" name="state" defaultValue={f.state}><option value="pending">Pending</option><option value="matched">Matched</option><option value="all">All</option></Select></FormField>
            <FormField label="Search" name="q"><Input id="q" name="q" defaultValue={f.q} placeholder="Transaction reference" /></FormField>
            <div className="flex items-end"><Button variant="secondary" className="w-full">Apply</Button></div>
          </div>
        </Card>
      </form>
      <form action={reconcilePayments}>
        <input type="hidden" name="back" value={back} />
        <BuilderLayout
          summary={[["Showing", rows.length], ["Unmatched value", pkr(total)], ["Refunds waiting", refunds.length]]}
          steps={[{ label: "Matched payments", done: c.pending === 0 }, { label: "Unmatched transactions", done: c.unmatched === 0 }, { label: "Refund review", done: refunds.length === 0 }, { label: "Export statement", done: false }]}
          actions={<><ButtonLink href={`/accountant/reconciliation/export?${qs}`} prefetch={false} variant="secondary">Export statement</ButtonLink><Button>Reconcile selected</Button></>}
        >
          <Card className="p-6">
            <CardHeader title="Transactions" subtitle={`${c.matched} matched · ${c.pending} pending overall`} />
            <ul className="mt-4 divide-y divide-line">
              {rows.length === 0 && <li className="py-3 text-[13px] text-muted">No transactions match these filters.</li>}
              {rows.map((r) => (
                <li key={r.id} className="grid grid-cols-[24px_1.2fr_1fr_110px_90px] items-center gap-3 py-3 text-[12px]">
                  <input type="checkbox" name="payment" value={r.id} disabled={r.reconciled || r.status !== "completed"} aria-label={`Select ${r.receipt_no}`} />
                  <span><span className="block font-bold text-ink">{r.reference || r.receipt_no}</span><span className="text-muted">{r.gateway ?? "Bank"} · {dateTime(r.received_at)}</span></span>
                  <span className="text-muted">{r.full_name} · {r.invoice_no ?? "No invoice"}</span>
                  <span className="text-right font-bold">{pkr(r.amount)}</span>
                  <Badge tone={r.reconciled ? "mint" : r.status !== "completed" ? "coral" : r.invoice_no ? "amber" : "coral"}>{r.reconciled ? "Matched" : r.status !== "completed" ? r.status : r.invoice_no ? "Pending" : "Unmatched"}</Badge>
                </li>
              ))}
            </ul>
          </Card>
        </BuilderLayout>
      </form>
      <Card className="mt-6 p-6" id="refunds">
        <CardHeader title="Refund review" subtitle="Approved refunds are posted to the bank account and reopen the invoice" />
        <ul className="mt-4 divide-y divide-line">
          {refunds.length === 0 && <li className="py-3 text-[13px] text-muted">No refunds waiting.</li>}
          {refunds.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-[13px]">
              <div><p className="font-bold text-ink">{pkr(r.amount)} · {r.full_name}</p><p className="text-[12px] text-muted">{r.receipt_no} · {r.reason}</p></div>
              <div className="flex gap-2"><form action={decideRefund.bind(null, r.id, "approved", "/accountant/reconciliation")}><Button size="sm">Approve</Button></form><form action={decideRefund.bind(null, r.id, "rejected", "/accountant/reconciliation")}><Button size="sm" variant="secondary">Reject</Button></form></div>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
