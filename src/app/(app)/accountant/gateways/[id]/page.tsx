import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/shell/page-header";
import { MethodList, ReceivingAccount } from "@/components/features/payment-methods";
import { WIZARD, WizardSteps, type WizardStep } from "@/components/features/payment-wizard";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { checkAccount, deleteDraft, disableAccount, editAccount, enableAccount, saveAccountDetails } from "@/lib/actions/payment-accounts";
import { requireSchoolUser } from "@/lib/auth";
import { accountOptions, methodChoice } from "@/lib/checkout";
import { sql } from "@/lib/db";
import { demoCheckoutEnabled } from "@/lib/fees-core";
import { ago, dateTime } from "@/lib/format";
import { checkoutEnvironment } from "@/lib/gateways";
import { JAZZCASH_METHODS } from "@/lib/gateways/jazzcash";
import { appUrl } from "@/lib/mailer";
import { accountErrors, accountLabel, accountStatus, hiddenReason, inCheckoutOrder, methodName, schoolAccount, SECRET_FIELDS, usableAccounts, type Account } from "@/lib/payment-accounts";
import { can } from "@/lib/permissions";
import { secretsReady } from "@/lib/secret-box";

export const metadata: Metadata = { title: "Payment method · School Pay" };
const HOME = "/accountant/gateways";
const ERR: Record<string, string> = {
  locked: "This account is in use or was replaced, so it can’t be edited directly. Choose Edit to prepare a replacement.", key: "Credentials can’t be stored yet: the server has no encryption key. Ask the platform team to set PAYMENT_SECRETS_KEY. The other details were not saved.",
  review: "Tick the box to confirm that you compared the details with the school’s records.", changed: "Someone changed these details in the meantime. Review them again.", busy: "Too many connection tests. Wait a few minutes.",
  incomplete: "Some details are missing. Complete them first.", unchecked: "Verify the setup before enabling it.", admin_only: "Only the school administrator can activate live payments.",
  live_off: "Live payments are turned off on this site (PAYMENTS_LIVE). The platform team turns them on.", https: "The site’s address (APP_URL) must start with https:// before live payments can be activated.",
  activate: "Confirm that the school wants to take live payments with this account.", callbacks: "Confirm that both addresses are registered in the provider’s portal.",
  sandbox_off: "Sandbox payments are turned off on this site, so families can’t be offered this account. It stays ready in sandbox.", demo_off: "Demo payments are turned off on this site.",
};
const ACTIONS: Record<string, string> = { draft_created: "Draft created", draft_saved: "Details saved", details_reviewed: "Details reviewed", test_passed: "Connection test passed", test_failed: "Connection test failed", enabled: "Enabled", disabled: "Disabled", reordered: "Order changed", replacement_started: "Replacement started" };
const FIELD: Record<string, string> = { label: "label", bank: "bank", title: "account title", number: "account number", instructions: "instructions", environment: "system", merchant_id: "merchant ID", channels: "channels", platform: "platform", account: "account number", password: "password", salt: "integrity salt", mpin: "MPIN", username: "API username" };

export default async function Method({ params, searchParams }: PageProps<"/accountant/gateways/[id]">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const [{ id }, sp] = [await params, await searchParams];
  const a = /^\d{1,9}$/.test(id) ? await schoolAccount(user.schoolId, Number(id)) : null;
  if (!a) notFound();
  const [manage, site, usable, history, [facts]] = await Promise.all([
    can(user, "settings.manage"), appUrl(), usableAccounts(user.schoolId),
    sql<{ action: string; name: string | null; created_at: string; details: { changed?: string[]; message?: string } }[]>`select l.action, u.name, l.created_at::text, l.details from audit_log l left join users u on u.id = l.user_id
      where l.school_id = ${user.schoolId} and l.entity = 'payment_account' and l.entity_id = ${String(a.id)} order by l.id desc limit 10`,
    sql<{ open: number; paid: number; heard: string | null; rejected: string | null }[]>`select count(*) filter (where i.status in ('created','processing','review'))::int as open, count(*) filter (where i.status = 'succeeded')::int as paid,
      (select max(e.received_at)::text from payment_webhook_events e join payment_intents x on x.id = e.intent_id where x.account_id = ${a.id} and e.signature_ok) as heard,
      (select max(created_at)::text from audit_log where school_id = ${user.schoolId} and action = 'payment.callback_rejected' and entity_id = ${a.provider} and created_at > now() - interval '7 days') as rejected
      from payment_intents i where i.account_id = ${a.id} and i.school_id = ${user.schoolId}`,
  ]);
  const errors = accountErrors(a), complete = Object.keys(errors).length === 0, status = accountStatus(a), name = methodName(a), auto = a.kind === "checkout", demo = a.environment === "demo";
  const reached = !complete ? 1 : a.check_state !== "ok" ? 2 : 4;
  const wanted = WIZARD.findIndex(([k]) => k === sp.step), at = a.state === "draft" && manage ? Math.max(1, Math.min(wanted < 1 ? reached : wanted, reached)) : -1;
  const step: WizardStep | null = at > 0 ? WIZARD[at][0] : null;
  const error = typeof sp.error === "string" && (sp.error === "test" ? `Connection test failed. ${a.check_message}` : ERR[sp.error] ?? "Something went wrong. Try again.");
  const callbacks = a.provider === "JazzCash" && auto && !demo && (
    <div>
      <p className="text-[13px] font-bold text-ink">Addresses to register in the JazzCash merchant portal</p>
      <dl className="mt-2 space-y-2 text-[13px]">
        {(["return", "ipn"] as const).map((k) => <div key={k}><dt className="text-muted">{k === "return" ? "Return URL" : "IPN (notification) URL"}</dt><dd className="font-mono text-[12px] break-all text-ink select-all">{site}/api/payments/{k}/jazzcash/{user.schoolId}</dd></div>)}
      </dl>
      <p className="mt-2 text-[12px] text-muted">They belong to this school and stay the same when you replace the account.{!site.startsWith("https://") && " JazzCash needs addresses that start with https://."}</p>
    </div>
  );
  const facts2: [string, ReactNode][] = auto ? [
    ["System", demo ? "Demo, no provider is contacted" : a.environment === "live" ? "Live" : "Sandbox"], ["Merchant account", accountLabel(a)],
    ...(!demo ? [["Credentials", a.details.saved?.length ? `Saved and encrypted: ${a.details.saved.map((s) => FIELD[s] ?? s).join(", ")}` : "Not entered"] as [string, ReactNode]] : []),
    ...(a.details.channels?.length ? [["Channels", a.details.channels.map((c) => JAZZCASH_METHODS[c] ?? c).join(", ")] as [string, ReactNode]] : []),
    ["Last test", a.checked_at ? `${a.check_state === "ok" ? "Passed" : "Failed"} ${ago(a.checked_at)}` : "Never"], ...(!demo ? [["Last verified notification", facts.heard ? ago(facts.heard) : "None yet"] as [string, ReactNode]] : []),
  ] : [];

  return (
    <>
      <PageHeader title={name} subtitle={step ? `Step ${at + 1} of 5: ${WIZARD[at][1].toLowerCase()}` : accountLabel(a)} actions={<ButtonLink href={HOME} size="sm" variant="secondary">All payment methods</ButtonLink>} />
      {step && <WizardSteps current={step} id={a.id} reached={reached} />}
      <div className="mb-4 space-y-3 empty:hidden">
        {error && <Notice tone="coral">{error}</Notice>}
        {sp.tested && <Notice>{demo ? "Demo test passed. No provider was contacted." : `${a.provider} accepted this account.`}</Notice>}
        {sp.check && !complete && <Notice tone="coral">Your draft is saved. Correct the marked fields to continue.</Notice>}
        {a.replaces_id && a.state === "draft" && <Notice tone="blue">This will replace the account families use now. That account stays in use until you enable this one.</Notice>}
        {a.state === "archived" && <Notice tone="blue">This account was replaced. It is kept so that payments started with it can still be confirmed.</Notice>}
        {a.environment === "sandbox" && <Notice tone="blue">Sandbox account: no real money moves. Set up the live account separately.</Notice>}
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          {step === "details" && <Details />}
          {step === "verify" && <Verify />}
          {step === "preview" && <Preview />}
          {step === "enable" && <Enable />}
          {!step && <Overview />}
        </div>
        <div className="space-y-6">
          <Card className="p-5">
            <CardHeader title="Status" />
            <p className="mt-3 flex flex-wrap gap-2"><Badge tone={status.tone}>{status.label}</Badge>{a.environment !== "manual" && <Badge tone={a.environment === "live" ? "mint" : a.environment === "sandbox" ? "blue" : "gray"}>{demo ? "Demo" : a.environment === "live" ? "Live" : "Sandbox"}</Badge>}</p>
            {a.check_state === "error" && <p className="mt-3 text-[12px] text-coral-ink">{a.check_message}</p>}
            <dl className="mt-4 space-y-2 text-[12px]">
              <div className="flex justify-between"><dt className="text-muted">Payments in progress</dt><dd className="font-bold text-ink">{facts.open}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Payments confirmed</dt><dd className="font-bold text-ink">{facts.paid}</dd></div>
            </dl>
            {manage && a.state === "draft" && <form action={deleteDraft.bind(null, a.id)} className="mt-4"><ConfirmButton title="Delete this draft?" body="The details you entered are removed. No payment is affected.">Delete draft</ConfirmButton></form>}
          </Card>
          <Card className="p-5">
            <CardHeader title="Change history" />
            <ul className="mt-3 space-y-3 text-[12px]">
              {history.length === 0 && <li className="text-muted">No changes recorded yet.</li>}
              {history.map((h, i) => <li key={i}><span className="font-bold text-ink">{ACTIONS[h.action.replace("payment_method.", "")] ?? h.action}</span>{h.details?.changed?.length ? <span className="text-muted">: {h.details.changed.map((c) => FIELD[c] ?? c).join(", ")}</span> : ""}<span className="block text-muted">{h.name ?? "System"}, {dateTime(h.created_at)}</span></li>)}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );

  function Details() {
    const show = Boolean(sp.check), err = (k: string) => (show ? errors[k] : undefined), d = a!.details;
    const field = (key: string, label: string, props: React.ComponentProps<"input"> = {}, hint?: string) => (
      <FormField label={label} name={key} error={err(key)} hint={hint}><Input id={key} name={key} aria-invalid={Boolean(err(key))} aria-describedby={err(key) ? `${key}-error` : undefined} autoComplete="off" {...props} /></FormField>
    );
    return (
      <form action={saveAccountDetails.bind(null, a!.id)} className="space-y-6" autoComplete="off">
        <Card className="p-6">
          <CardHeader title={auto ? "Merchant account" : "Receiving account"} subtitle={auto ? "Copy these from the provider’s merchant portal or onboarding e-mail" : "Families see these details, so copy them exactly"} />
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            {!auto && <>
              {a!.kind === "bank" && field("bank", "Bank name", { defaultValue: d.bank, maxLength: 60, placeholder: "Meezan Bank" })}
              {field("title", "Account title", { defaultValue: d.title, maxLength: 80, placeholder: "Cedar School" })}
              {field("number", a!.kind === "bank" ? "Account number or IBAN" : `${a!.provider} wallet number`, { defaultValue: d.number, maxLength: 40, placeholder: a!.kind === "bank" ? "PK36 SCBL 0000 0011 2345 6702" : "03XXXXXXXXX", inputMode: a!.kind === "bank" ? "text" : "tel" })}
            </>}
            {auto && <>
              <FormField label="System" name="environment" hint="Sandbox and live accounts are set up separately">
                <Select id="environment" name="environment" defaultValue={a!.environment}>
                  {demoCheckoutEnabled() && <option value="demo">Demo, practice without a provider</option>}<option value="sandbox">Sandbox, the provider’s test system</option><option value="live">Live, real money</option>
                </Select>
              </FormField>
              {field("merchant_id", a!.provider === "Easypaisa" ? "Store ID" : "Merchant ID", { defaultValue: a!.merchant_id, maxLength: 40 })}
              {!demo && a!.provider === "Easypaisa" && field("account", "Merchant account number", { defaultValue: d.account, maxLength: 20, inputMode: "numeric" })}
              {!demo && (SECRET_FIELDS[a!.provider] ?? []).map((f) => <div key={f.key}>
                {field(f.key, f.label, { type: "password", autoComplete: "new-password", maxLength: 200, placeholder: d.saved?.includes(f.key) ? "Saved. Leave blank to keep it" : "" }, d.saved?.includes(f.key) ? "Saved ••••••••" : f.optional ? `Optional. ${f.hint}` : f.hint)}
                {f.optional && d.saved?.includes(f.key) && <label className="mt-2 flex items-center gap-2 text-[12px] text-ink"><input type="checkbox" name={`remove_${f.key}`} /> Remove the saved {f.label}</label>}
              </div>)}
              {!demo && a!.provider === "JazzCash" && <>
                <FormField label="Platform" name="platform" hint="Your onboarding e-mail says which"><Select id="platform" name="platform" defaultValue={d.platform ?? "current"}><option value="current">onlinepayments.jazzcash.com.pk</option><option value="classic">payments.jazzcash.com.pk</option></Select></FormField>
                <fieldset className="md:col-span-2"><legend className="mb-[6px] text-[10px] font-bold text-muted uppercase">Channels in the merchant agreement</legend>
                  <div className="flex flex-wrap gap-4">{Object.entries(JAZZCASH_METHODS).map(([code, label]) => <label key={code} className="flex items-center gap-2 text-[13px] text-ink"><input type="checkbox" name="channels" value={code} defaultChecked={d.channels?.includes(code)} /> {label}</label>)}</div>
                  {err("channels") && <p className="mt-1 text-[11px] font-bold text-[#a23b22]">{err("channels")}</p>}
                </fieldset>
              </>}
            </>}
            {field("label", "Name for staff", { defaultValue: a!.label, maxLength: 60, placeholder: auto ? "Main campus merchant" : "Fee collection account" }, "Optional. Shown in reconciliation")}
            {!auto && <div className="md:col-span-2"><FormField label="Payment instructions" name="instructions" error={err("instructions")} hint="Families read this next to the account details"><Textarea id="instructions" name="instructions" rows={4} maxLength={500} defaultValue={d.instructions} aria-invalid={Boolean(err("instructions"))} placeholder="Transfer the exact amount and write the invoice number in the note. Verification takes one working day." /></FormField></div>}
          </div>
          {auto && !demo && !secretsReady() && <div className="mt-4"><Notice tone="amber">This server can’t store credentials yet. The platform team has to set PAYMENT_SECRETS_KEY first.</Notice></div>}
          {auto && <p className="mt-4 text-[12px] text-muted">Changed the system? Save the draft, and the fields for that system appear. Credentials are encrypted and never shown again.</p>}
        </Card>
        {callbacks && <Card className="p-6">{callbacks}</Card>}
        <div className="flex flex-wrap gap-2"><SubmitButton name="then" value="continue">Save and continue</SubmitButton><SubmitButton name="then" value="later" variant="secondary">Save draft and finish later</SubmitButton></div>
      </form>
    );
  }

  function Verify() {
    if (!auto) return (
      <Card className="p-6">
        <CardHeader title="Check the receiving details" subtitle="Compare them with a bank statement, cheque book or the wallet app. A wrong digit sends families’ money to someone else." />
        <div className="mt-4"><ReceivingAccount kind={a!.kind} provider={a!.provider} details={a!.details} amount="Depends on the invoice" invoice="Invoice number" /></div>
        <form action={checkAccount.bind(null, a!.id)} className="mt-6 space-y-4">
          <input type="hidden" name="version" value={a!.version} />
          <label className="flex items-start gap-2 text-[13px] font-bold text-ink"><input type="checkbox" name="reviewed" className="mt-[3px]" /> I compared the title and number with the school’s own records, and they belong to the school.</label>
          <div className="flex gap-2"><SubmitButton>Details are correct</SubmitButton><ButtonLink href={`${HOME}/${a!.id}?step=details`} variant="secondary">Change details</ButtonLink></div>
        </form>
      </Card>
    );
    return (
      <>
        <Card className="p-6">
          <CardHeader title="Connection test" subtitle={demo ? "The demo test contacts nobody. A reference starting with “fail” is refused, to practise." : `Asks ${a!.provider} whether it accepts these credentials. No money moves.`} />
          <dl className="mt-4 grid gap-3 text-[13px] sm:grid-cols-2">{facts2.map(([k, v]) => <div key={k}><dt className="text-muted">{k}</dt><dd className="font-bold text-ink">{v}</dd></div>)}</dl>
          {a!.check_state === "error" && <div className="mt-4"><Notice tone="amber">What to check: the system (sandbox or live) matches the credentials, every value was copied without spaces, and {a!.provider} has activated the merchant account.</Notice></div>}
          <div className="mt-6 flex flex-wrap gap-2">
            <form action={checkAccount.bind(null, a!.id)}><SubmitButton pendingText="Testing…" variant={a!.check_state === "ok" ? "secondary" : "primary"}>{a!.check_state === "none" ? "Test connection" : "Test again"}</SubmitButton></form>
            {a!.check_state === "ok" && <ButtonLink href={`${HOME}/${a!.id}?step=preview`}>Continue to preview</ButtonLink>}
            <ButtonLink href={`${HOME}/${a!.id}?step=details`} variant="secondary">Change details</ButtonLink>
          </div>
        </Card>
        {callbacks && <Card className="p-6">{callbacks}</Card>}
        {a!.environment === "live" && <Card className="p-6"><CardHeader title="Before live activation" /><ul className="mt-3 list-disc space-y-1 pl-5 text-[13px] text-ink"><li>{a!.provider} has approved the school’s merchant application.</li><li>These are production credentials, not the sandbox ones.</li>{a!.provider === "JazzCash" && <li>Both addresses are registered in the production portal.</li>}<li>The same steps worked with a sandbox account.</li></ul></Card>}
      </>
    );
  }

  /** The list families would see with this account enabled, in the place it would get. */
  function withThis(): Account[] {
    const others = usable.filter((x) => x.id !== a!.id && x.id !== a!.replaces_id && (demo || x.environment !== "demo" || !auto));
    const spot = usable.find((x) => x.id === a!.replaces_id)?.priority ?? 1e6;
    return inCheckoutOrder([...others, { ...a!, priority: spot, trouble: false }]);
  }

  function Preview() {
    return (
      <>
        <Card className="p-6">
          <CardHeader title="What families will see" subtitle={`${a!.replaces_id ? "This account in the place of the one it replaces." : "This method as a backup, after the ones you already use."} You choose the order in the next step.${auto && !demo && usable.some((x) => x.environment === "demo") ? " Demo methods disappear once a real one is enabled." : ""}`} />
          <div className="mt-4"><MethodList choices={withThis().flatMap(accountOptions).map(methodChoice)} preview /></div>
        </Card>
        {!auto && <Card className="p-6">
          <CardHeader title="After they choose it" subtitle="Example for invoice INV-000123 of PKR 12,500" />
          <div className="mt-4"><ReceivingAccount kind={a!.kind} provider={a!.provider} details={a!.details} amount="PKR 12,500" invoice="INV-000123" /></div>
          <p className="mt-4 text-[12px] text-muted">Below this they enter the transaction reference, the date and an optional proof. They then see “Awaiting verification” until an accountant confirms.</p>
        </Card>}
        <div className="flex gap-2"><ButtonLink href={`${HOME}/${a!.id}?step=enable`}>Continue</ButtonLink><ButtonLink href={HOME} variant="secondary">Finish later</ButtonLink></div>
      </>
    );
  }

  function Enable() {
    const live = a!.environment === "live", others = usable.filter((x) => x.id !== a!.replaces_id);
    const blocked = live && checkoutEnvironment() !== "live" ? ERR.live_off : live && user.role !== "school_admin" ? ERR.admin_only : live && !site.startsWith("https://") ? ERR.https : a!.environment === "sandbox" && checkoutEnvironment() !== "sandbox" ? ERR.sandbox_off : null;
    return (
      <Card className="p-6">
        <CardHeader title={a!.state === "disabled" ? "Enable again" : "Enable and set the order"} subtitle={accountLabel(a!)} />
        {blocked ? <div className="mt-4"><Notice tone="amber">{blocked}</Notice></div> : (
          <form action={enableAccount.bind(null, a!.id)} className="mt-4 space-y-4">
            <input type="hidden" name="version" value={a!.version} />
            <fieldset className="space-y-2 text-[13px] text-ink">
              <legend className="mb-1 font-bold">Where should families see it?</legend>
              <label className="flex items-center gap-2"><input type="radio" name="place" value="default" defaultChecked={others.length === 0} /> First, as the school’s default</label>
              <label className="flex items-center gap-2"><input type="radio" name="place" value="backup" defaultChecked={others.length > 0} /> {a!.replaces_id ? "In the place of the account it replaces" : "As a backup, after the methods already enabled"}</label>
            </fieldset>
            {live && a!.provider === "JazzCash" && <label className="flex items-start gap-2 text-[13px] text-ink"><input type="checkbox" name="callbacks" className="mt-[3px]" defaultChecked={Boolean(a!.callbacks_confirmed_at)} /> Both addresses are registered in the JazzCash production portal.</label>}
            {live && <label className="flex items-start gap-2 text-[13px] font-bold text-ink"><input type="checkbox" name="activate" className="mt-[3px]" /> The school wants to take real payments with this account from now on.</label>}
            <div className="flex gap-2"><SubmitButton>{live ? "Activate live payments" : "Enable"}</SubmitButton><ButtonLink href={HOME} variant="secondary">Keep it off for now</ButtonLink></div>
          </form>
        )}
      </Card>
    );
  }

  function Overview() {
    const hidden = a!.state === "enabled" ? hiddenReason(a!) : null;
    return (
      <>
        <Card className="p-6">
          <CardHeader title={auto ? "Merchant account" : "Receiving account"} subtitle={auto ? `Payments are confirmed by ${demo ? "the demo page" : a!.provider}` : "Payments are checked by an accountant"} />
          <div className="mt-4">{auto ? <dl className="grid gap-3 text-[13px] sm:grid-cols-2">{facts2.map(([k, v]) => <div key={k}><dt className="text-muted">{k}</dt><dd className="font-bold text-ink">{v}</dd></div>)}</dl> : <ReceivingAccount kind={a!.kind} provider={a!.provider} details={a!.details} amount="Depends on the invoice" invoice="Invoice number" />}</div>
          {hidden && <div className="mt-4"><Notice tone="amber">Families don’t see this method. {hidden}</Notice></div>}
          {facts.rejected && auto && !demo && <div className="mt-4"><Notice tone="coral">A {a!.provider} notification with a wrong signature was refused {ago(facts.rejected)}. If payments stop confirming, compare the integrity salt with the portal.</Notice></div>}
          {manage && a!.state !== "archived" && <div className="mt-6 flex flex-wrap gap-2">
            {a!.state !== "draft" && <form action={editAccount.bind(null, a!.id)}><SubmitButton variant="secondary">Edit</SubmitButton></form>}
            {auto && a!.state !== "draft" && <form action={checkAccount.bind(null, a!.id)}><SubmitButton variant="secondary" pendingText="Testing…">Test connection</SubmitButton></form>}
            {a!.state === "enabled" && <form action={disableAccount.bind(null, a!.id)}><ConfirmButton variant="secondary" size="md" title="Disable this method?" confirmLabel="Disable" body={`New payments can’t use it.${facts.open ? ` ${facts.open} payment(s) in progress are still followed.` : ""}`}>Disable</ConfirmButton></form>}
          </div>}
        </Card>
        {callbacks && a!.state !== "archived" && <Card className="p-6">{callbacks}</Card>}
        {manage && a!.state === "disabled" && a!.check_state === "ok" && <Enable />}
      </>
    );
  }
}
