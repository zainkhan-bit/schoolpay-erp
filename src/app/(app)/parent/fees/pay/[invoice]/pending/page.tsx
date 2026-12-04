import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dateTime, pkr } from "@/lib/format";

export const metadata: Metadata = { title: "Payment pending · School Pay" };

/** Shown when the family returns before the provider has confirmed a payment. Never invites a second payment while one is pending. */
export default async function PendingPage({ params, searchParams }: PageProps<"/parent/fees/pay/[invoice]/pending">) {
  const user = await requireSchoolUser(["parent"]);
  const { invoice } = await params;
  const intent = String((await searchParams).intent ?? "");
  const [pi] = await sql<{ id: string; amount: number; gateway: string; status: string; created_at: string; expired: boolean; receipt_no: string | null }[]>`
    select p.id, p.amount::float, p.gateway, p.status, p.created_at::text, p.created_at < now() - interval '30 minutes' as expired, pay.receipt_no
    from payment_intents p join invoices i on i.id = p.invoice_id left join payments pay on pay.id = p.payment_id
    where p.id = ${intent} and p.created_by = ${user.id} and i.invoice_no = ${invoice}`;
  if (!pi) notFound();
  if (pi.status === "succeeded" && pi.receipt_no) redirect(`/receipts/${pi.receipt_no}`);
  const pending = pi.status === "created" && !pi.expired;
  return (
    <div className="mx-auto max-w-[520px] py-6">
      <Card className="p-6">
        <p className="text-[11px] font-bold text-brand uppercase">{pending ? "Pending" : pi.status === "created" ? "Expired" : pi.status}</p>
        <h1 className="mt-2 text-[22px] font-bold text-ink">{pending ? "Payment verification pending" : pi.status === "created" ? "This payment session expired" : `Payment ${pi.status}`}</h1>
        <p className="mt-2 text-[13px] text-muted">
          {pending ? "Do not pay again while confirmation is pending. We’ll update your fees and send a receipt as soon as the provider confirms." : "No money was taken for this session. You can safely start a new payment."}
        </p>
        <ul className="mt-4 space-y-2 rounded-12 bg-canvas p-4 text-[12px]">
          <li className="flex justify-between"><span className="text-muted">Transaction reference</span><span className="font-bold text-ink">{pi.id.slice(-8).toUpperCase()}</span></li>
          <li className="flex justify-between"><span className="text-muted">Amount</span><span className="font-bold text-ink">{pkr(pi.amount)} via {pi.gateway}</span></li>
          <li className="flex justify-between"><span className="text-muted">Started</span><span className="font-bold text-ink">{dateTime(pi.created_at)}</span></li>
          <li className="flex justify-between"><span className="text-muted">Status</span><Badge tone={pending ? "amber" : "gray"}>{pending ? "PENDING" : pi.status === "created" ? "EXPIRED" : pi.status.toUpperCase()}</Badge></li>
        </ul>
        {pending && <div className="mt-4"><Notice tone="amber">If the money left your account but this stays pending for more than an hour, contact the finance office with the reference above.</Notice></div>}
        <div className="mt-6 flex flex-wrap gap-2">
          {pending ? <ButtonLink href={`/parent/fees/pay/${invoice}/pending?intent=${pi.id}`}>Check payment status</ButtonLink> : <ButtonLink href={`/parent/fees/pay/${invoice}`}>Start a new payment</ButtonLink>}
          {pending && <ButtonLink href={`/parent/fees/pay/${invoice}/provider?intent=${pi.id}`} variant="secondary">Return to provider</ButtonLink>}
          <ButtonLink href="/parent/fees#history" variant="secondary">Back to fees</ButtonLink>
        </div>
      </Card>
    </div>
  );
}
