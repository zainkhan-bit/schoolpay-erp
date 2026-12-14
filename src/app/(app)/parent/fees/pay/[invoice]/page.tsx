import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { startWallet } from "@/lib/actions/wallet";
import { walletGateway } from "@/lib/wallet-gateways";
import { startCheckout } from "@/lib/actions/family";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { demoCheckoutEnabled, payableInvoice } from "@/lib/fees-core";
import { date, pkr } from "@/lib/format";

export const metadata: Metadata = { title: "Online payment checkout · School Pay" };

export default async function Checkout({ params, searchParams }: PageProps<"/parent/fees/pay/[invoice]">) {
  const user = await requireSchoolUser(["parent"]);
  const { invoice } = await params;
  const sp = await searchParams;
  const [inv] = await sql<{ invoice_no: string; period: string; due_on: string; amount: number; discount: number; fine: number; paid: number; balance: number; status: string; student: string; student_id: number }[]>`
    select i.invoice_no, i.period, i.due_on::text, i.amount::float, i.discount::float, i.fine::float, i.paid::float, (i.amount - i.discount + i.fine - i.paid)::float as balance, i.status, s.full_name as student, s.id as student_id
    from invoices i join students s on s.id = i.student_id join guardians g on g.id = s.guardian_id
    where i.invoice_no = ${invoice} and i.school_id = ${user.schoolId} and g.user_id = ${user.id}`;
  if (!inv) notFound();
  const [active] = await sql<{ intent_id: string; created_by: number }[]>`
    select w.intent_id, p.created_by from live_wallet_orders w join payment_intents p on p.id = w.intent_id
    join invoices i on i.id = w.invoice_id where i.invoice_no = ${invoice} and w.school_id = ${user.schoolId}
    and w.status in ('pending', 'review')`;
  const lines = await sql<{ description: string; amount: number }[]>`select description, amount::float from invoice_lines where invoice_id = (select id from invoices where invoice_no = ${invoice} and school_id = ${user.schoolId}) order by id`;
  const configured = await sql<{ provider: string; mode: string }[]>`select provider, mode from payment_gateways where school_id = ${user.schoolId} and enabled and status = 'connected' order by id`;
  const demo = demoCheckoutEnabled() && !configured.some(g => walletGateway(user.schoolId, g.provider));
  const gateways = configured.filter(g => {
    const wallet = walletGateway(user.schoolId, g.provider);
    return demo || (wallet && g.mode === (wallet.sandbox ? "test" : "live"));
  });
  const payable = payableInvoice(inv);
  const min = Math.min(500, inv.balance);

  return (
    <>
      <PageHeader title="Online payment checkout" subtitle={`Pay a school fee securely · ${inv.student}`} />
      {!demo && gateways.length === 0 && <Notice tone="amber">Online checkout is currently unavailable. Contact the school accounts office for payment options.</Notice>}
      {demo && <Notice tone="blue">Demo checkout. No funds will be transferred.</Notice>}
      {sp.failed && <div className="mb-4"><Notice tone="coral">The provider declined the payment. Nothing was charged. Try again or choose another method.</Notice></div>}
      {sp.cancelled && <div className="mb-4"><Notice tone="amber">You cancelled the payment at the provider. Nothing was charged.</Notice></div>}
      {sp.error === "amount" && <div className="mb-4"><Notice tone="coral">Enter an amount between {pkr(min)} and {pkr(inv.balance)}.</Notice></div>}
      {sp.error === "gateway" && <div className="mb-4"><Notice tone="coral">Choose one of the available payment methods.</Notice></div>}
      {sp.error === "wallet" && <Notice tone="coral">Enter a valid wallet number and, for JazzCash, the last six CNIC digits.</Notice>}
      {sp.error === "pending" && <Notice tone="amber">This invoice already has a payment awaiting confirmation.</Notice>}
      {active && <div className="mb-4 space-y-2">
        <Notice tone="amber">This invoice already has a wallet payment awaiting confirmation or review.</Notice>
        {active.created_by === user.id && <ButtonLink href={`/parent/fees/pay/${invoice}/pending?intent=${active.intent_id}`}>View payment status</ButtonLink>}
      </div>}
      <form action={(demo ? startCheckout : startWallet).bind(null, inv.invoice_no)}>
        <BuilderLayout
          summary={[["Invoice", inv.invoice_no], ["Period", inv.period], ["Due", date(inv.due_on + "T12:00:00")], ["Outstanding", pkr(inv.balance)]]}
          steps={[{ label: "Review amount", done: false }, { label: "Provider checkout", done: false }, { label: "Receipt issued after confirmation", done: false }]}
          actions={<>
            <ButtonLink href={`/parent/fees?child=${inv.student_id}`} variant="secondary">Cancel</ButtonLink>
            {payable && !active && gateways.length > 0 && <SubmitButton pendingText="Opening provider…">Continue to payment</SubmitButton>}
          </>}
        >
          <Card className="p-6">
            <CardHeader title="Details" subtitle="Review the information before continuing." />
            {!payable ? <div className="mt-4"><Notice>This invoice has no outstanding balance.</Notice></div> : (
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <FormField label="Invoice" name="inv"><Input id="inv" value={inv.invoice_no} readOnly /></FormField>
                <FormField label="Outstanding" name="out"><Input id="out" value={pkr(inv.balance)} readOnly /></FormField>
                <FormField label="Amount (PKR)" name="amount" hint={`Pay in full or at least ${pkr(min)}`}><Input id="amount" name="amount" type="number" min={min} max={inv.balance} step="0.01" defaultValue={inv.balance} required /></FormField>
                <FormField label="Payment method" name="gateway">
                  <Select id="gateway" name="gateway" required defaultValue="">
                    <option value="" disabled>Select method</option>
                    {gateways.map((g) => <option key={g.provider} value={g.provider}>{g.provider}</option>)}
                  </Select>
                </FormField>
                {!demo && gateways.length > 0 && <>
                  <FormField label="Wallet mobile number" name="mobile"><Input id="mobile" name="mobile" type="tel" autoComplete="off" pattern="03[0-9]{9}" required /></FormField>
                  {gateways.some(g => g.provider === "JazzCash") && <FormField label="Last six CNIC digits (JazzCash only)" name="cnic"><Input id="cnic" name="cnic" inputMode="numeric" autoComplete="off" pattern="[0-9]{6}" maxLength={6} /></FormField>}
                </>}
                {gateways.length === 0 && <div className="md:col-span-2"><Notice tone="amber">Online payment is not set up at this school yet. Please pay at the accounts office.</Notice></div>}
              </div>
            )}
          </Card>
          <Card className="p-6">
            <CardHeader title="Invoice breakdown" />
            <dl className="mt-4 space-y-2 text-[13px]">
              {lines.map((l, i) => <div key={i} className="flex justify-between"><dt className="text-muted">{l.description}</dt><dd className="text-ink">{pkr(l.amount)}</dd></div>)}
              {inv.discount > 0 && <div className="flex justify-between"><dt className="text-muted">Discount</dt><dd className="text-brand">−{pkr(inv.discount)}</dd></div>}
              {inv.fine > 0 && <div className="flex justify-between"><dt className="text-muted">Late fine</dt><dd className="text-coral-ink">{pkr(inv.fine)}</dd></div>}
              {inv.paid > 0 && <div className="flex justify-between"><dt className="text-muted">Already paid</dt><dd className="text-ink">−{pkr(inv.paid)}</dd></div>}
              <div className="flex justify-between border-t border-line pt-2 font-bold"><dt>Balance</dt><dd>{pkr(inv.balance)}</dd></div>
            </dl>
          </Card>
        </BuilderLayout>
      </form>
    </>
  );
}
