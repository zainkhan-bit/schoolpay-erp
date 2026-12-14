import { requirePermission } from "@/lib/permissions";
import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Textarea } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { SubmitButton } from "@/components/ui/submit";
import { decideRefund, requestRefund } from "@/lib/actions/finance";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, pkr } from "@/lib/format";

export const metadata: Metadata = { title: "Refund request · School Pay" };
const ERR: Record<string, string> = {
  receipt: "No receipt with that number was found.", status: "Only completed payments can be refunded.", amount: "The refund is more than what can still be refunded on that receipt.",
  reason: "Give a reason (at least 10 characters).", own_refund: "You requested this refund, so another accountant or the administrator must approve it.",
};

type Row = { id: number; receipt_no: string; student: string; method: string; amount: number; reason: string; status: string; created_at: string; requested_by: number | null; by: string | null; decider: string | null };

export default async function RefundsPage({ searchParams }: PageProps<"/accountant/refunds">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  await requirePermission(user, "fees.refund");
  const sp = await searchParams;
  const rows = await sql<Row[]>`
    select r.id, p.receipt_no, s.full_name as student, p.method, r.amount::float, r.reason, r.status, r.created_at::text, r.requested_by, u.name as by, d.name as decider
    from refunds r join payments p on p.id = r.payment_id left join students s on s.id = p.student_id left join users u on u.id = r.requested_by left join users d on d.id = r.decided_by
    where r.school_id = ${user.schoolId} order by (r.status = 'pending') desc, r.created_at desc limit 50`;
  const receipts = await sql<{ receipt_no: string; full_name: string; amount: number }[]>`
    select p.receipt_no, s.full_name, p.amount::float from payments p join students s on s.id = p.student_id where p.school_id = ${user.schoolId} and p.status = 'completed' order by p.received_at desc limit 200`;
  const pending = rows.filter((r) => r.status === "pending");
  return (
    <>
      <PageHeader title="Refund request" subtitle="Review and authorize payment refunds. A second person approves every refund." actions={<ButtonLink href="/accountant/cash-book" size="sm" variant="secondary">Financial reversals</ButtonLink>} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Please check the form."}{sp.max ? ` Up to ${pkr(Number(sp.max))} can be refunded.` : ""}</Notice></div>}
      {sp.requested && <div className="mb-4"><Notice>Refund requested. It waits for approval before money leaves the account.</Notice></div>}
      {sp.refund && <div className="mb-4"><Notice>Refund {sp.refund === "approved" ? "approved and paid out; the invoice and cash book were updated" : "rejected"}.</Notice></div>}
      <form action={requestRefund} className="mb-6">
        <BuilderLayout
          summary={[["Waiting for approval", pending.length], ["Pending amount", pkr(pending.reduce((a, r) => a + r.amount, 0))]]}
          steps={[{ label: "Find the receipt", done: false }, { label: "Amount and reason", done: false }, { label: "Approval required", done: false }, { label: "Review transaction history", done: true }]}
          actions={<SubmitButton>Request refund</SubmitButton>}
        >
          <Card className="p-6">
            <CardHeader title="New refund" subtitle="Refunds go back by the original payment method" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Payment reference" name="receipt" className="sm:col-span-2">
                <input id="receipt" name="receipt" list="receipt-list" required placeholder="Search receipt, e.g. RCPT-000123" autoComplete="off" className="h-[44px] w-full rounded-12 border border-line bg-paper px-3 text-[13px] text-ink outline-none focus:border-brand" />
                <datalist id="receipt-list">{receipts.map((r) => <option key={r.receipt_no} value={`${r.receipt_no} · ${r.full_name} · ${pkr(r.amount)}`} />)}</datalist>
              </FormField>
              <FormField label="Refund amount" name="amount"><Input id="amount" name="amount" type="number" min={1} step="1" required placeholder="Enter amount" /></FormField>
              <FormField label="Method" name="method"><Input id="method" value="Original payment method" disabled readOnly /></FormField>
              <FormField label="Reason" name="reason" className="sm:col-span-2"><Textarea id="reason" name="reason" rows={3} required placeholder="Enter reason" /></FormField>
            </div>
          </Card>
        </BuilderLayout>
      </form>
      <Card className="p-6">
        <CardHeader title="Refunds" subtitle="Approving pays the refund, reopens the invoice balance and writes the cash book entry" />
        <div className="mt-4"><DataTable rows={rows} rowKey={(r) => r.id} empty="No refunds yet." columns={[
          { key: "r", header: "Receipt", cell: (r) => <a className="font-bold text-brand" href={`/receipts/${r.receipt_no}`}>{r.receipt_no}</a> },
          { key: "s", header: "Student", cell: (r) => <span>{r.student}<br /><span className="text-[11px] text-muted">{r.reason}</span></span> },
          { key: "a", header: "Amount", align: "right", cell: (r) => pkr(r.amount) },
          { key: "b", header: "Requested", cell: (r) => `${r.by ?? "—"} · ${ago(r.created_at)}` },
          { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status} label={r.decider && r.status !== "pending" ? `${r.status} by ${r.decider}` : undefined} /> },
          { key: "x", header: "", align: "right", cell: (r) => r.status !== "pending" ? null : r.requested_by === user.id && user.role !== "school_admin" ? <span className="text-[11px] text-muted">Needs another approver</span> : (
            <div className="flex justify-end gap-2"><form action={decideRefund.bind(null, r.id, "approved", "/accountant/refunds")}><Button size="sm">Approve</Button></form><form action={decideRefund.bind(null, r.id, "rejected", "/accountant/refunds")}><Button size="sm" variant="secondary">Reject</Button></form></div>
          ) },
        ]} /></div>
      </Card>
    </>
  );
}
