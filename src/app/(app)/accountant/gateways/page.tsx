import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { MethodList } from "@/components/features/payment-methods";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { saveOnlineRules } from "@/lib/actions/online-payments";
import { moveAccount } from "@/lib/actions/payment-accounts";
import { requireSchoolUser } from "@/lib/auth";
import { checkoutOptions, methodChoice, schoolPaymentText } from "@/lib/checkout";
import { sql } from "@/lib/db";
import { pkr } from "@/lib/format";
import { accountLabel, accountStatus, hiddenReason, methodName, schoolAccounts, type Account } from "@/lib/payment-accounts";
import { can } from "@/lib/permissions";
import { getSetting } from "@/lib/settings";

export const metadata: Metadata = { title: "Payment gateways · School Pay" };
const ERR: Record<string, string> = { missing: "That payment method was not found.", minimum: "Enter the smallest part payment in whole rupees." };
export const ENVIRONMENT = { manual: null, demo: { label: "Demo", tone: "gray" }, sandbox: { label: "Sandbox", tone: "blue" }, live: { label: "Live", tone: "mint" } } as const;

export default async function Gateways({ searchParams }: PageProps<"/accountant/gateways">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const sp = await searchParams;
  const [accounts, manage, rules, { options }, printed, [open]] = await Promise.all([
    schoolAccounts(user.schoolId), can(user, "settings.manage"), getSetting(user.schoolId, "fees"), checkoutOptions(user.schoolId), schoolPaymentText(user.schoolId),
    sql<{ exceptions: number; transfers: number }[]>`select (select count(*) from payment_exceptions where school_id = ${user.schoolId} and status = 'open')::int as exceptions,
      (select count(*) from payment_intents where school_id = ${user.schoolId} and mode = 'manual' and status = 'processing')::int as transfers`,
  ]);
  const enabled = accounts.filter((a) => a.state === "enabled"), rest = accounts.filter((a) => a.state !== "enabled");
  const card = (a: Account, i?: number) => {
    const status = accountStatus(a), environment = ENVIRONMENT[a.environment], hidden = a.state === "enabled" ? hiddenReason(a) : null;
    return (
      <li key={a.id} className="flex flex-wrap items-center justify-between gap-4 py-4" data-account={a.id}>
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-[14px] font-bold text-ink">
            {i !== undefined && <Badge tone={i === 0 ? "mint" : "gray"}>{i === 0 ? "Default" : `Backup ${i}`}</Badge>}
            <Link href={`/accountant/gateways/${a.id}`} className="hover:text-brand">{methodName(a)}</Link>
            <Badge tone={status.tone}>{status.label}</Badge>{environment && <Badge tone={environment.tone}>{environment.label}</Badge>}
          </p>
          <p className="mt-1 text-[12px] text-muted">{accountLabel(a) === methodName(a) ? "No details yet" : accountLabel(a)} · {a.kind === "checkout" ? "Confirmed by the provider" : "Checked by an accountant"}{a.replaces_id && a.state === "draft" ? " · Replaces an account in use" : ""}</p>
          {hidden && <p className="mt-1 text-[12px] font-bold text-coral-ink">Families don’t see it. {hidden}</p>}
          {a.state === "enabled" && !hidden && a.trouble && <p className="mt-1 text-[12px] font-bold text-coral-ink">The provider is not answering, so families see the backups first for now.</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {manage && i !== undefined && enabled.length > 1 && <>
            {i > 0 && <form action={moveAccount.bind(null, a.id, "default")}><SubmitButton size="sm" variant="secondary">Make default</SubmitButton></form>}
            {i > 1 && <form action={moveAccount.bind(null, a.id, "up")}><SubmitButton size="sm" variant="secondary" aria-label={`Move ${methodName(a)} up`}>Up</SubmitButton></form>}
            {i < enabled.length - 1 && <form action={moveAccount.bind(null, a.id, "down")}><SubmitButton size="sm" variant="secondary" aria-label={`Move ${methodName(a)} down`}>Down</SubmitButton></form>}
          </>}
          <ButtonLink size="sm" variant={a.state === "draft" ? "primary" : "secondary"} href={`/accountant/gateways/${a.id}`}>{a.state === "draft" && manage ? "Continue setup" : "Open"}</ButtonLink>
        </div>
      </li>
    );
  };
  return (
    <>
      <PageHeader title="Payment gateways" subtitle="How families can pay this school, and in which order they see it" actions={<>
        <ButtonLink href="/accountant/reconciliation" size="sm" variant="secondary">Reconciliation</ButtonLink>{manage && <ButtonLink href="/accountant/gateways/new" size="sm">Add payment method</ButtonLink>}</>} />
      <div className="mb-4 space-y-3 empty:hidden">
        {typeof sp.error === "string" && <Notice tone="coral">{ERR[sp.error] ?? "Something went wrong. Try again."}</Notice>}
        {sp.saved && <Notice>Draft saved. Finish it whenever you are ready.</Notice>}
        {sp.enabled && <Notice>Enabled. New payments can use it from now on.</Notice>}
        {sp.disabled && <Notice tone="amber">Disabled. New payments can’t use it. Payments already started are still followed.</Notice>}
        {sp.ordered && <Notice>Order saved.</Notice>}
        {sp.deleted && <Notice>Draft deleted.</Notice>}
        {sp.rules && <Notice>Online payment rules saved.</Notice>}
        {!manage && <Notice tone="blue">You can view these settings. Only a school administrator can change them.</Notice>}
        {open.transfers > 0 && <Notice tone="amber">{open.transfers} transfer{open.transfers === 1 ? "" : "s"} to verify. <Link className="font-bold underline" href="/accountant/reconciliation?view=transfers">Open the queue</Link></Notice>}
        {open.exceptions > 0 && <Notice tone="amber">{open.exceptions} online payment{open.exceptions === 1 ? " needs" : "s need"} review. <Link className="font-bold underline" href="/accountant/reconciliation?view=exceptions">Open exceptions</Link></Notice>}
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="space-y-6">
          <Card className="p-6">
            <CardHeader title="Enabled methods" subtitle="Families see the default first, then the backups in this order" />
            {enabled.length ? <ol className="mt-2 divide-y divide-line">{enabled.map(card)}</ol> : <p className="mt-4 text-[13px] text-muted">No method is enabled. Families see your payment instructions and pay at the school.</p>}
          </Card>
          {rest.length > 0 && <Card className="p-6">
            <CardHeader title="Drafts and disabled methods" subtitle="Families don’t see these" />
            <ul className="mt-2 divide-y divide-line">{rest.map((a) => card(a))}</ul>
          </Card>}
          <Card className="p-6" id="rules">
            <CardHeader title="Online payment rules" subtitle="They apply to every method and to parents and students alike" />
            <form action={saveOnlineRules} className="mt-4 space-y-4">
              <div className="flex flex-wrap items-end gap-4">
                <label className="flex h-[44px] items-center gap-2 text-[13px] font-bold text-ink"><input type="checkbox" name="partial" defaultChecked={rules.onlinePartial} disabled={!manage} /> Families may pay part of an invoice</label>
                <FormField label="Smallest part payment (PKR)" name="minimum" className="w-[220px]"><Input id="minimum" name="minimum" type="number" min={1} step={1} defaultValue={rules.onlineMinimum} disabled={!manage} /></FormField>
              </div>
              <FormField label="School payment instructions" name="paymentInstructions" hint="Printed on vouchers, and shown when no method is available">
                <Textarea id="paymentInstructions" name="paymentInstructions" rows={3} maxLength={500} defaultValue={rules.paymentInstructions} disabled={!manage} placeholder="For example: Pay at the accounts office, Monday to Friday, 8 AM to 2 PM." />
              </FormField>
              {manage && <SubmitButton variant="secondary">Save rules</SubmitButton>}
            </form>
            <p className="mt-3 text-[12px] text-muted">{rules.onlinePartial ? `Families can pay from ${pkr(rules.onlineMinimum)} up to the balance.` : "Families must pay the whole balance at once."}</p>
          </Card>
        </div>
        <Card className="h-fit p-6">
          <CardHeader title="What families see now" subtitle="On the payment page of an open invoice" />
          <div className="mt-4">{options.length ? <MethodList choices={options.map(methodChoice)} preview /> : <Notice tone="amber">Online payment is not set up at this school yet. {printed.text || "Please pay at the accounts office."}</Notice>}</div>
          <p className="mt-4 text-[12px] text-muted">Vouchers print: {printed.transfers.join("; ") || "no bank account"}{printed.text ? ` · ${printed.text}` : ""}</p>
        </Card>
      </div>
    </>
  );
}
