import { requirePermission } from "@/lib/permissions";
import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge, type Tone } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Textarea } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { SubmitButton } from "@/components/ui/submit";
import { decideRefund, requestRefund } from "@/lib/actions/finance";
import { cancelRefund, checkRefund, confirmRefund, retryRefund } from "@/lib/actions/online-payments";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, pkrExact as pkr } from "@/lib/format";

export const metadata: Metadata = { title: "Refund request · School Pay" };
const ERR: Record<string, string> = {
  receipt: "No receipt with that number was found.", status: "Only completed payments can be refunded.", amount: "The refund is more than what can still be refunded on that receipt.",
  reason: "Give a reason (at least 10 characters).", changed: "That refund has already moved on. Its current state is shown below.",
  reference: "Enter the refund reference from the provider’s portal.", reference_used: "That provider reference is already recorded on another refund.",
  unreachable: "The provider could not be reached. Try again later or check its portal.",
  not_shown: "The provider’s status inquiry does not show this refund. It only reports refunds of a whole payment, so check the provider’s portal and record what it shows.",
 own_refund: "You requested this refund, so another accountant or the administrator must approve it.",
};

const DONE: Record<string, { tone: "mint" | "amber" | "coral"; text: string }> = {
  approved: { tone: "mint", text: "Refund approved and paid out; the invoice and cash book were updated." },
  confirmed: { tone: "mint", text: "The provider confirmed the refund; the invoice and cash book were updated." },
  rejected: { tone: "mint", text: "Refund rejected." },
  manual: { tone: "amber", text: "Refund approved. Make it in the provider’s portal, then record its reference below. Nothing is booked until then." },
  failed: { tone: "coral", text: "The provider did not make this refund, so nothing was booked. See the reason below." },
  unknown: { tone: "amber", text: "The provider did not answer clearly, so the refund may or may not have gone through. Check before sending it again." },
};
const STATE: Record<string, { tone: Tone; label: string }> = {
  sending: { tone: "amber", label: "Sent, no answer yet" }, unknown: { tone: "amber", label: "Not confirmed" }, failed: { tone: "coral", label: "Refused by provider" }, manual: { tone: "amber", label: "Waiting for portal refund" },
};

type Row = { id: number; receipt_no: string | null; reference: string | null; gateway: string | null; provider_status: string; provider_ref: string; provider_note: string; stuck: boolean; student: string | null; method: string | null; amount: number; reason: string; status: string; created_at: string; requested_by: number | null; by: string | null; decider: string | null };

export default async function RefundsPage({ searchParams }: PageProps<"/accountant/refunds">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  await requirePermission(user, "fees.refund");
  const sp = await searchParams;
  const rows = await sql<Row[]>`
    select r.id, p.receipt_no, coalesce(e.reference, '') as reference, coalesce(p.gateway, e.provider) as gateway, r.provider_status, r.provider_ref, r.provider_note, coalesce(r.sent_at < now() - interval '2 minutes', true) as stuck,
      s.full_name as student, p.method, r.amount::float, r.reason, r.status, r.created_at::text, r.requested_by, u.name as by, d.name as decider
    from refunds r left join payments p on p.id = r.payment_id left join payment_exceptions e on e.id = r.exception_id
    left join payment_intents a on a.id = e.intent_id left join invoices i on i.id = a.invoice_id left join students s on s.id = coalesce(p.student_id, i.student_id) left join users u on u.id = r.requested_by left join users d on d.id = r.decided_by
    where r.school_id = ${user.schoolId} order by (r.status = 'pending' or (r.status = 'approved' and r.provider_status <> '')) desc, r.created_at desc limit 50`;
  const receipts = await sql<{ receipt_no: string; full_name: string; amount: number }[]>`
    select p.receipt_no, s.full_name, p.amount::float from payments p join students s on s.id = p.student_id where p.school_id = ${user.schoolId} and p.status = 'completed' order by p.received_at desc limit 200`;
  const pending = rows.filter((r) => r.status === "pending");
  return (
    <>
      <PageHeader title="Refund request" subtitle="Review and authorize payment refunds. A second person approves every refund." actions={<ButtonLink href="/accountant/cash-book" size="sm" variant="secondary">Financial reversals</ButtonLink>} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Please check the form."}{sp.max ? ` Up to ${pkr(Number(sp.max))} can be refunded.` : ""}</Notice></div>}
      {sp.requested && <div className="mb-4"><Notice>Refund requested. It waits for approval before money leaves the account.</Notice></div>}
      {typeof sp.refund === "string" && DONE[sp.refund] && <div className="mb-4"><Notice tone={DONE[sp.refund].tone}>{DONE[sp.refund].text}</Notice></div>}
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
              <FormField label="Refund amount" name="amount"><Input id="amount" name="amount" type="number" min={0.01} step="0.01" required placeholder="Enter amount" /></FormField>
              <FormField label="Method" name="method"><Input id="method" value="Original payment method" disabled readOnly /></FormField>
              <FormField label="Reason" name="reason" className="sm:col-span-2"><Textarea id="reason" name="reason" rows={3} required placeholder="Enter reason" /></FormField>
            </div>
          </Card>
        </BuilderLayout>
      </form>
      <Card className="p-6">
        <CardHeader title="Refunds" subtitle="A refund is booked when the money has gone back. Refunds of online payments wait for the provider’s confirmation." />
        <div className="mt-4"><DataTable caption="Refunds" rows={rows} rowKey={(r) => r.id} empty="No refunds yet." columns={[
          { key: "r", header: "Receipt", cell: (r) => <span>{r.receipt_no ? <a className="font-bold text-brand" href={`/receipts/${r.receipt_no}`}>{r.receipt_no}</a> : <span className="font-bold">Held money</span>}<br /><span className="text-[11px] text-muted">{[r.gateway, r.reference].filter(Boolean).join(" · ")}</span></span> },
          { key: "s", header: "Student", cell: (r) => <span>{r.student}<br /><span className="text-[11px] text-muted">{r.reason}</span></span> },
          { key: "a", header: "Amount", align: "right", cell: (r) => pkr(r.amount) },
          { key: "b", header: "Requested", cell: (r) => `${r.by ?? "—"} · ${ago(r.created_at)}` },
          { key: "st", header: "Status", cell: (r) => <span>{r.status === "approved" && STATE[r.provider_status] ? <Badge tone={STATE[r.provider_status].tone}>{STATE[r.provider_status].label}</Badge> : <StatusBadge status={r.status} label={r.decider && r.status !== "pending" ? `${r.status} by ${r.decider}` : undefined} />}
            {(r.provider_ref || r.provider_note) && <span className="mt-1 block max-w-[240px] text-[11px] text-muted">{[r.provider_ref && `Provider reference ${r.provider_ref}`, r.provider_note].filter(Boolean).join(". ")}</span>}</span> },
          { key: "x", header: "Action", align: "right", cell: (r) => r.status === "approved" && r.provider_status ? <Follow r={r} /> : r.status !== "pending" ? null : r.requested_by === user.id && user.role !== "school_admin" ? <span className="text-[11px] text-muted">Needs another approver</span> : (
            <div className="flex justify-end gap-2"><form action={decideRefund.bind(null, r.id, "approved", "/accountant/refunds")}><SubmitButton size="sm" pendingText="Working…">Approve</SubmitButton></form><form action={decideRefund.bind(null, r.id, "rejected", "/accountant/refunds")}><SubmitButton size="sm" variant="secondary" pendingText="Working…">Reject</SubmitButton></form></div>
          ) },
        ]} /></div>
      </Card>
    </>
  );
}

/** What can still be done with an approved refund, depending on what the provider said about it. */
function Follow({ r }: { r: Row }) {
  if (r.provider_status === "sending" && !r.stuck) return <span className="text-[11px] text-muted">Waiting for the provider</span>;
  const unsure = r.provider_status === "unknown" || r.provider_status === "sending";
  return (
    <div className="flex flex-col items-end gap-2">
      <form action={confirmRefund.bind(null, r.id)} className="flex flex-wrap justify-end gap-2">
        <Input name="reference" aria-label={`Provider refund reference for refund ${r.id}`} placeholder="Portal refund reference" className="h-9 w-[180px]" maxLength={80} />
        <SubmitButton size="sm" name="outcome" value="refunded">Record as refunded</SubmitButton>
        {unsure && <SubmitButton size="sm" variant="secondary" name="outcome" value="not_refunded">Portal shows no refund</SubmitButton>}
      </form>
      <div className="flex flex-wrap justify-end gap-2">
        {unsure && <form action={checkRefund.bind(null, r.id)}><SubmitButton size="sm" variant="secondary" pendingText="Checking…">Check with provider</SubmitButton></form>}
        {r.provider_status === "failed" && <form action={retryRefund.bind(null, r.id)}><SubmitButton size="sm" variant="secondary" pendingText="Sending…">Send again</SubmitButton></form>}
        {!unsure && <form action={cancelRefund.bind(null, r.id)}><SubmitButton size="sm" variant="ghost" pendingText="Cancelling…">Cancel refund</SubmitButton></form>}
      </div>
    </div>
  );
}
