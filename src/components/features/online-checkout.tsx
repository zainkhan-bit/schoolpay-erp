import { notFound, redirect } from "next/navigation";
import { BuilderLayout } from "@/components/features/builder";
import { HostedRedirect, StatusPoll } from "@/components/features/checkout-client";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { MethodList, ReceivingAccount } from "@/components/features/payment-methods";
import { cancelAttempt, checkAttempt, completeCheckout, setAttemptAside, startCheckout, submitTransfer } from "@/lib/actions/checkout";
import { requireSchoolUser } from "@/lib/auth";
import { checkoutOptions, FAMILY, feesPath, methodChoice, payerAttempt, payerInvoice, schoolPaymentText } from "@/lib/checkout";
import { sql } from "@/lib/db";
import { demoCheckoutEnabled, payableInvoice, payableRange } from "@/lib/fees-core";
import { familyText } from "@/lib/family-language";
import { pkrExact as pkr } from "@/lib/format";
import { getSetting } from "@/lib/settings";

/** The family checkout, shared by the parent and student portals. */
type Props = { invoice: string; sp: Record<string, string | string[] | undefined> };
const family = () => requireSchoolUser([...FAMILY]);
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export async function CheckoutPage({ invoice, sp }: Props) {
  const user = await family();
  const f = familyText(user.locale), t = f.t;
  const inv = await payerInvoice(user, invoice);
  if (!inv) notFound();
  const fees = feesPath(user), here = `${fees}/pay/${inv.invoice_no}`;
  const [lines, { demo, options }, rules, [active]] = await Promise.all([
    sql<{ description: string; amount: number }[]>`select description, amount from invoice_lines where invoice_id = ${inv.id} order by id`,
    checkoutOptions(user.schoolId),
    getSetting(user.schoolId, "fees"),
    sql<{ id: string; mine: boolean; status: string; mode: string }[]>`select id, coalesce(created_by = ${user.id}, false) as mine, status, mode from payment_intents where invoice_id = ${inv.id} and mode <> 'demo' and set_aside_at is null
      and (status = 'review' or (status in ('created','processing') and sent_at is not null and (mode = 'manual' or expires_at > now()))) order by created_at desc limit 1`,
  ]);
  const other = options.length ? null : await schoolPaymentText(user.schoolId);
  const payable = payableInvoice(inv);
  const { min, max } = payableRange(inv.balance, rules);
  const whole = min >= max;
  const errors: Record<string, string> = {
    amount: whole ? t("The full balance of {max} has to be paid at once.", { max: pkr(max) }) : t("Enter an amount between {min} and {max}.", { min: pkr(min), max: pkr(max) }),
    gateway: t("That payment method is no longer available. Choose one of the methods below."), wallet: t("Enter the 11-digit mobile number of the wallet, starting with 03."),
    pending: t("Someone else in the family has a payment open for this invoice. Wait until it finishes or they cancel it."),
    busy: t("Too many payment attempts. Wait a few minutes and try again."), unavailable: t("Online payment is not available right now. Please pay at the accounts office."),
  };
  return (
    <>
      <PageHeader title={t("Online payment checkout")} subtitle={t("Pay a school fee securely · {child}", { child: inv.student })} />
      <div className="mb-4 space-y-3 empty:hidden">
        {demo && <Notice tone="blue">{t("Methods marked Demo are for practice. No funds will be transferred with them.")}</Notice>}
        {options.some((o) => o.account.environment === "sandbox") && <Notice tone="blue">{t("Sandbox checkout. This school is testing online payments and no real money moves.")}</Notice>}
        {other && <Notice tone="amber"><span className="whitespace-pre-line">{t("Online payment is not set up at this school yet.")} {other.text || t("Please pay at the accounts office.")}</span></Notice>}
        {sp.aside && <Notice tone="amber">{t("Your earlier payment is still being checked with the provider. If it was paid after all, we post it or the accounts office contacts you. Choose another method below only if you did not finish paying it.")}</Notice>}
        {sp.failed && <Notice tone="coral">{t("The provider declined the payment. Nothing was charged. Try again or choose another method.")}</Notice>}
        {sp.cancelled && <Notice tone="amber">{t("The payment was cancelled. You can start again whenever you are ready.")}</Notice>}
        {errors[one(sp.error)] && <Notice tone="coral">{errors[one(sp.error)]}</Notice>}
        {active && <Notice tone="amber">{t(active.status === "review" ? "This invoice already has a payment or transfer under review by the accounts office." : active.mode === "manual" ? "This invoice already has a transfer awaiting verification by the accounts office." : "This invoice already has a payment waiting for confirmation.")}{active.mine ? ` ${t("Open it to see its status before paying again.")}` : ""}</Notice>}
        {active?.mine && <ButtonLink href={`${here}/pending?intent=${active.id}`}>{t("View payment status")}</ButtonLink>}
      </div>
      <form action={startCheckout.bind(null, inv.invoice_no)}>
        <BuilderLayout t={t}
          summary={[[t("Invoice"), inv.invoice_no], [t("Period"), inv.period], [t("Due"), f.date(inv.due_on + "T12:00:00")], [t("Outstanding"), pkr(inv.balance)]]}
          steps={[{ label: t("Review amount"), done: false }, { label: t("Pay with the method you choose"), done: false }, { label: t("Receipt issued after confirmation"), done: false }]}
          actions={<>
            <ButtonLink href={user.role === "parent" ? `${fees}?child=${inv.student_id}` : fees} variant="secondary">{t("Cancel")}</ButtonLink>
            {payable && !active && options.length > 0 && <SubmitButton pendingText={t("Please wait…")}>{t("Continue to payment")}</SubmitButton>}
          </>}
        >
          <Card className="p-6">
            <CardHeader title={t("Details")} subtitle={t("Review the information before continuing.")} />
            {!payable ? <div className="mt-4"><Notice>{inv.status === "void" ? t("This invoice was voided by the school.") : t("This invoice has no outstanding balance.")}</Notice></div> : (
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <FormField label={t("Invoice amount")} name="total"><Input id="total" value={pkr(inv.amount - inv.discount + inv.fine)} readOnly /></FormField>
                <FormField label={t("Already paid")} name="paid"><Input id="paid" value={pkr(inv.paid)} readOnly /></FormField>
                <FormField label={t("Outstanding")} name="out"><Input id="out" value={pkr(inv.balance)} readOnly /></FormField>
                <FormField label={t("Amount to pay (PKR)")} name="amount" hint={whole ? t("This school accepts only the full balance online") : t("Pay in full or at least {min}", { min: pkr(min) })}>
                  <Input id="amount" name="amount" type="number" min={min} max={max} step="0.01" defaultValue={max} readOnly={whole} required />
                </FormField>
                {options.length > 0 && !active && <div className="md:col-span-2"><MethodList t={t} choices={options.map(methodChoice)} /></div>}
              </div>
            )}
          </Card>
          <Card className="p-6">
            <CardHeader title={t("Invoice breakdown")} />
            <dl className="mt-4 space-y-2 text-[13px]">
              {lines.map((l, i) => <div key={i} className="flex justify-between"><dt className="text-muted">{l.description}</dt><dd className="text-ink">{pkr(l.amount)}</dd></div>)}
              {inv.discount > 0 && <div className="flex justify-between"><dt className="text-muted">{t("Discount")}</dt><dd className="text-brand">−{pkr(inv.discount)}</dd></div>}
              {inv.fine > 0 && <div className="flex justify-between"><dt className="text-muted">{t("Late fine")}</dt><dd className="text-coral-ink">{pkr(inv.fine)}</dd></div>}
              {inv.paid > 0 && <div className="flex justify-between"><dt className="text-muted">{t("Already paid")}</dt><dd className="text-ink">−{pkr(inv.paid)}</dd></div>}
              <div className="flex justify-between border-t border-line pt-2 font-bold"><dt>{t("Balance")}</dt><dd>{pkr(inv.balance)}</dd></div>
            </dl>
          </Card>
        </BuilderLayout>
      </form>
    </>
  );
}

const TRANSFER_ERR: Record<string, string> = {
  reference: "Enter the transaction reference from your bank or wallet receipt, 4 to 40 characters.", sent_on: "Choose the day you sent the money. It can’t be in the future.",
  proof: "The proof must be a PDF, JPG or PNG of up to 2 MB.", again: "You have already sent this reference for another payment. Check the reference on your receipt.", busy: "Too many tries. Wait a few minutes.",
};

/** Shows where to send the money and takes the reference of the transfer. */
export async function TransferPage({ invoice, sp }: Props) {
  const user = await family();
  const f = familyText(user.locale), t = f.t;
  const a = await payerAttempt(user, invoice, one(sp.intent));
  if (!a || a.mode !== "manual" || !a.account_details) notFound();
  const here = `${feesPath(user)}/pay/${a.invoice_no}`;
  if (a.status !== "created") redirect(`${here}/pending?intent=${a.id}`);
  const current = a.account_state === "enabled", today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
  return (
    <div className="mx-auto max-w-[560px] space-y-6 py-6">
      <Card className="p-6">
        <h1 className="text-[22px] font-bold text-ink">{a.gateway}</h1>
        <p className="mt-1 mb-4 text-[13px] text-muted">{current ? t("Step 1. Send exactly {amount} to this account of {school}.", { amount: pkr(a.amount), school: a.school }) : t("The details this payment started with")}</p>
        {!current && <div className="mb-4"><Notice tone="coral">{t("The school no longer uses this account. Do not send money to it. If you have already sent it, enter the reference below. Otherwise start again from the invoice.")}</Notice></div>}
        <ReceivingAccount t={t} kind={a.account_kind!} provider={a.gateway.split(" ")[0]} details={a.account_details} amount={pkr(a.amount)} invoice={a.invoice_no} />
      </Card>
      <Card className="p-6">
        <CardHeader title={current ? t("Step 2. Tell us about your transfer") : t("Tell us about your transfer")} subtitle={t("Do this only after you have sent the money")} />
        {TRANSFER_ERR[one(sp.error)] && <div className="mt-4"><Notice tone="coral">{t(TRANSFER_ERR[one(sp.error)])}</Notice></div>}
        <form action={submitTransfer.bind(null, a.invoice_no, a.id)} className="mt-4 space-y-4">
          <FormField label={t("Transaction reference")} name="reference" hint={t("From your bank or wallet receipt")}><Input id="reference" name="reference" minLength={4} maxLength={40} autoComplete="off" required /></FormField>
          <FormField label={t("Date sent")} name="sent_on"><Input id="sent_on" name="sent_on" type="date" max={today} defaultValue={today} required /></FormField>
          <FormField label={t("Proof of payment")} name="proof" hint={t("Optional. PDF, JPG or PNG, up to 2 MB")}><input id="proof" name="proof" type="file" accept="application/pdf,image/png,image/jpeg" className="block w-full text-[13px]" /></FormField>
          <div className="flex flex-wrap gap-2"><SubmitButton pendingText={t("Sending…")}>{t("I have sent the money")}</SubmitButton><ButtonLink href={here} variant="secondary">{t("Choose another method")}</ButtonLink></div>
        </form>
      </Card>
    </div>
  );
}

export async function GoPage({ invoice, sp }: Props) {
  const user = await family();
  const f = familyText(user.locale), t = f.t;
  const a = await payerAttempt(user, invoice, one(sp.intent));
  if (!a || a.mode === "demo" || a.mode === "manual") notFound();
  const status = `${feesPath(user)}/pay/${a.invoice_no}/pending?intent=${a.id}`;
  return (
    <Card className="mx-auto max-w-[520px] space-y-4 p-6">
      <h1 className="text-[22px] font-bold text-ink">{t("Opening {gateway}", { gateway: a.gateway })}</h1>
      <p className="text-[13px] text-muted">{t("{amount} for invoice {invoice} · Reference {reference}", { amount: pkr(a.amount), invoice: a.invoice_no, reference: a.reference })}</p>
      <HostedRedirect invoice={a.invoice_no} intent={a.id} statusHref={status} texts={{ opening: t("Taking you to {gateway}…", { gateway: a.gateway }), failed: t("We couldn’t open {gateway}. Check your connection and try again. Nothing was charged.", { gateway: a.gateway }), again: t("Try again") }} />
      <ButtonLink href={status} variant="secondary">{t("See payment status")}</ButtonLink>
    </Card>
  );
}

const VIEW: Record<string, { tone: Tone; label: string; title: string; text: string }> = {
  pending: { tone: "amber", label: "PENDING", title: "Payment verification pending", text: "Do not pay again while confirmation is pending. You can close this page: we’ll update your fees and send the receipt as soon as the provider confirms." },
  unopened: { tone: "gray", label: "NOT STARTED", title: "Payment not started", text: "The provider’s page was not opened yet, so nothing was charged." },
  succeeded: { tone: "mint", label: "PAID", title: "Payment received", text: "The provider confirmed this payment." },
  failed: { tone: "coral", label: "FAILED", title: "Payment failed", text: "The provider did not complete this payment. You can safely try again." },
  cancelled: { tone: "gray", label: "CANCELLED", title: "Payment cancelled", text: "This payment was cancelled. You can start a new one." },
  expired: { tone: "gray", label: "EXPIRED", title: "This payment session expired", text: "The provider has no completed payment for this session. You can safely start a new one." },
  review: { tone: "amber", label: "UNDER REVIEW", title: "Payment under review", text: "The provider’s confirmation did not match this payment, so the accounts office is checking it. Do not pay again. They will contact you with the result." },
};

const TRANSFER_VIEW: typeof VIEW = {
  ...VIEW,
  pending: { tone: "amber", label: "AWAITING VERIFICATION", title: "Transfer awaiting verification", text: "The accounts office is checking your transfer against the school’s records. You will get the receipt when it is confirmed. Do not send the money again." },
  unopened: { tone: "gray", label: "NOT SENT", title: "Transfer not sent yet", text: "Open the account details, send the money and give us the reference." },
  succeeded: { tone: "mint", label: "PAID", title: "Payment received", text: "The accounts office confirmed this transfer." },
  failed: { tone: "coral", label: "NOT CONFIRMED", title: "Transfer not confirmed", text: "The accounts office could not confirm this transfer. Check the reason below. Contact them if you did send the money." },
};

/** Shows only what the provider has confirmed to the server. Coming back from the provider's page proves nothing by itself. */
export async function StatusPage({ invoice, sp }: Props) {
  const user = await family();
  const f = familyText(user.locale), t = f.t;
  const a = await payerAttempt(user, invoice, one(sp.intent));
  if (!a) notFound();
  const here = `${feesPath(user)}/pay/${a.invoice_no}`, demo = a.mode === "demo", open = a.status === "created" || a.status === "processing";
  const manual = a.mode === "manual";
  const key = !open ? a.status : manual ? (a.status === "processing" ? "pending" : a.expired ? "expired" : "unopened") : demo ? (a.expired ? "expired" : "pending") : a.sent ? "pending" : a.expired ? "expired" : "unopened";
  const view = (manual ? TRANSFER_VIEW : VIEW)[key], pending = key === "pending", retry = ["failed", "cancelled", "expired"].includes(key);
  const auto = !demo && !manual;
  const others = pending && auto ? (await checkoutOptions(user.schoolId)).options.filter((o) => o.name !== `${a.gateway} Checkout`) : [];
  const extra = a.status === "succeeded" ? Math.round((a.amount - (a.receipt_amount ?? 0)) * 100) / 100 : 0;
  return (
    <div className="mx-auto max-w-[520px] py-6">
      {pending && auto && <StatusPoll invoice={a.invoice_no} intent={a.id} status={a.status} />}
      <Card className="p-6">
        <h1 className="text-[22px] font-bold text-ink">{t(view.title)}</h1>
        <p className="mt-2 text-[13px] text-muted">{t(view.text)}</p>
        <ul className="mt-4 space-y-2 rounded-12 bg-canvas p-4 text-[12px]">
          <li className="flex justify-between gap-3"><span className="text-muted">{t("Payment reference")}</span><span className="font-bold break-all text-ink">{a.reference}</span></li>
          <li className="flex justify-between"><span className="text-muted">{t("Invoice")}</span><span className="font-bold text-ink">{a.invoice_no}</span></li>
          <li className="flex justify-between"><span className="text-muted">{t("Amount")}</span><span className="font-bold text-ink">{t("{amount} via {gateway}", { amount: pkr(a.amount), gateway: a.gateway })}</span></li>
          <li className="flex justify-between"><span className="text-muted">{t("Started")}</span><span className="font-bold text-ink">{f.dateTime(a.created_at)}</span></li>
          <li className="flex items-center justify-between"><span className="text-muted">{t("Status")}</span><Badge tone={view.tone}>{t(view.label)}</Badge></li>
          {a.transfer_ref && <li className="flex justify-between gap-3"><span className="text-muted">{t("Your transaction reference")}</span><span className="font-bold break-all text-ink">{a.transfer_ref}</span></li>}
          {a.receipt_no && <li className="flex justify-between"><span className="text-muted">{t("Receipt")}</span><span className="font-bold text-ink">{a.receipt_no}</span></li>}
          {key === "failed" && a.provider_message && <li className="flex justify-between gap-3"><span className="text-muted">{t("Reason")}</span><span className="text-end font-bold text-ink">{a.provider_message}</span></li>}
        </ul>
        <div className="mt-4 space-y-3 empty:hidden" aria-live="polite">
          {sp.submitted && pending && manual && <Notice>{t("Your reference was sent to the accounts office.")}</Notice>}
          {sp.start === "failed" && pending && <Notice tone="coral">{t("{gateway} could not start this payment just now. If you did not approve anything on your phone, you can use another method below.", { gateway: a.gateway })}</Notice>}
          {a.set_aside && open && <Notice tone="amber">{t("You chose to pay another way. We still check this payment, so nothing is lost if it was paid.")}</Notice>}
          {sp.checked === "unreachable" && <Notice tone="coral">{t("{gateway} could not be reached just now, so the status is unchanged. We’ll keep checking.", { gateway: a.gateway })}</Notice>}
          {sp.checked === "1" && pending && <Notice tone="amber">{t("Checked just now: {gateway} has not confirmed this payment yet. Confirmation can take a few minutes.", { gateway: a.gateway })}</Notice>}
          {pending && auto && <Notice tone="amber">{t("If the money left your account but this stays pending for more than an hour, contact the accounts office with the reference above.")}</Notice>}
          {others.length > 0 && !a.set_aside && <p className="text-[12px] text-muted">{t("Also available: {names}.", { names: [...new Set(others.map((o) => o.name))].join(", ") })}</p>}
          {extra > 0 && <Notice tone="amber">{t("{amount} was more than the invoice still needed, because it was paid another way in the meantime. The accounts office holds it and will contact you.", { amount: pkr(extra) })}</Notice>}
        </div>
        <div className="mt-6 flex flex-wrap gap-2">
          {a.receipt_no && <ButtonLink href={`/receipts/${a.receipt_no}`}>{t("View receipt")}</ButtonLink>}
          {pending && auto && <form action={checkAttempt.bind(null, a.invoice_no, a.id)}><SubmitButton pendingText={t("Checking…")}>{t("Check payment status")}</SubmitButton></form>}
          {pending && demo && <ButtonLink href={`${here}/pending?intent=${a.id}`}>{t("Check payment status")}</ButtonLink>}
          {key === "unopened" && manual && <ButtonLink href={`${here}/transfer?intent=${a.id}`}>{t("Open account details")}</ButtonLink>}
          {open && !manual && !a.expired && (demo ? pending : true) && (demo || a.gateway !== "Easypaisa") && <ButtonLink href={`${here}/${demo ? "provider" : "go"}?intent=${a.id}`} variant={key === "unopened" ? "primary" : "secondary"}>{demo ? t("Return to provider") : t("Return to {gateway}", { gateway: a.gateway })}</ButtonLink>}
          {open && !demo && !a.set_aside && <form action={cancelAttempt.bind(null, a.invoice_no, a.id)}><SubmitButton variant="secondary" pendingText={t("Cancelling…")}>{manual ? t("Withdraw, I did not send it") : t("Cancel this payment")}</SubmitButton></form>}
          {others.length > 0 && !a.set_aside && <form action={setAttemptAside.bind(null, a.invoice_no, a.id)}><SubmitButton variant="secondary" pendingText={t("Checking first…")}>{t("Pay another way")}</SubmitButton></form>}
          {retry && <ButtonLink href={here}>{t("Start a new payment")}</ButtonLink>}
          <ButtonLink href={`${feesPath(user)}#history`} variant="secondary">{t("Back to fees")}</ButtonLink>
        </div>
      </Card>
    </div>
  );
}

/** Stand-in for a provider's hosted page, for local development. */
export async function DemoProviderPage({ invoice, sp }: Props) {
  const user = await family();
  const a = await payerAttempt(user, invoice, one(sp.intent));
  if (!a || a.mode !== "demo" || !demoCheckoutEnabled()) notFound();
  const finish = (outcome: "paid" | "failed" | "cancelled") => completeCheckout.bind(null, a.invoice_no, a.id, outcome);
  return (
    <div className="mx-auto max-w-[440px] py-6">
      <Card className="p-6">
        <p className="text-[11px] font-bold text-brand uppercase">{a.gateway} · demo checkout</p>
        <h1 className="mt-2 text-[22px] font-bold text-ink">Pay {pkr(a.amount)}</h1>
        <p className="mt-1 text-[12px] text-muted">To {a.school} · Invoice {a.invoice_no} · Reference {a.reference}</p>
        <div className="mt-4"><Notice tone="blue">Demo provider page. With a merchant account the family completes this step on {a.gateway}’s own site, and the school’s server confirms it with {a.gateway}.</Notice></div>
        {a.status !== "created" ? <div className="mt-4"><Notice tone="amber">This payment session is already {a.status}.</Notice></div> : (
          <div className="mt-6 grid gap-2">
            <form action={finish("paid")}><Button className="w-full">Approve payment</Button></form>
            <form action={finish("failed")}><Button variant="secondary" className="w-full">Simulate a declined payment</Button></form>
            <form action={finish("cancelled")}><Button variant="ghost" className="w-full">Cancel and return to school</Button></form>
            <a href={`${feesPath(user)}/pay/${a.invoice_no}/pending?intent=${a.id}`} className="mt-1 text-center text-[11px] font-bold text-muted underline">Simulate leaving before the bank confirms</a>
          </div>
        )}
      </Card>
    </div>
  );
}
