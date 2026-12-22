import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, type Tone } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { saveGateway, saveOnlineRules, testGateway } from "@/lib/actions/online-payments";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { demoCheckoutEnabled } from "@/lib/fees-core";
import { ago, pkr } from "@/lib/format";
import { gatewayFor, maskId, REAL_PROVIDERS } from "@/lib/gateways";
import { appUrl } from "@/lib/mailer";
import { can } from "@/lib/permissions";
import { getSetting } from "@/lib/settings";

export const metadata: Metadata = { title: "Payment gateways · School Pay" };
const PROVIDERS = ["JazzCash", "Easypaisa", "Stripe", "1LINK / bank transfer"];
type G = { provider: string; mode: string; merchant_id: string; enabled: boolean; status: string; secret_hint: string; webhook_verified: boolean; last_tested_at: string | null };
const ERR: Record<string, string> = {
  merchant_id: "Merchant reference: 4–40 letters, numbers, dashes or underscores.", secret: "Enter a secret key for the demo gateway.", provider: "Choose a provider.",
  test: "Connection test failed.", setup: "This provider has no working account on the server yet, so families can’t use it. See the setup problem below.",
  busy: "Too many connection tests. Wait a few minutes.", minimum: "Enter the smallest part payment in whole rupees.",
};
const MODE: Record<string, { label: string; tone: Tone }> = { live: { label: "Live", tone: "mint" }, sandbox: { label: "Sandbox", tone: "blue" }, demo: { label: "Demo", tone: "gray" }, none: { label: "Not set up", tone: "gray" } };

export default async function Gateways({ searchParams }: PageProps<"/accountant/gateways">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const sp = await searchParams;
  const [rows, manage, rules, site] = await Promise.all([
    sql<G[]>`select provider, mode, merchant_id, enabled, status, secret_hint, webhook_verified, last_tested_at::text from payment_gateways where school_id = ${user.schoolId} order by provider`,
    can(user, "settings.manage"), getSetting(user.schoolId, "fees"), appUrl(),
  ]);
  const demoAllowed = demoCheckoutEnabled();
  const list = PROVIDERS.map((provider) => {
    const row = rows.find((r) => r.provider === provider), { gateway, problem } = gatewayFor(user.schoolId, provider);
    const mode = gateway?.mode ?? (demoAllowed && row ? "demo" : "none");
    // A test passed with an earlier account says nothing about the one on the server now.
    const current = !gateway || (row?.merchant_id === gateway.merchant && (row.mode === "live") === (gateway.mode === "live"));
    const status = mode === "none" ? "not_connected" : row && current ? row.status : "not_connected";
    return { provider, row, gateway, problem, mode, status, offered: Boolean(row?.enabled) && status === "connected" };
  });
  const g = list.find((x) => x.provider === sp.provider) ?? list.find((x) => x.gateway) ?? list.find((x) => x.row) ?? list[0];
  const { provider, row, gateway } = g, real = REAL_PROVIDERS.some((p) => p === provider), demo = g.mode === "demo";
  const [[events], [open]] = await Promise.all([
    sql<{ last: string | null; rejected: string | null }[]>`select (select max(received_at)::text from payment_webhook_events where school_id = ${user.schoolId} and provider = ${provider.toLowerCase()} and signature_ok) as last,
      (select max(created_at)::text from audit_log where school_id = ${user.schoolId} and action = 'payment.callback_rejected' and entity_id = ${provider} and created_at > now() - interval '7 days') as rejected`,
    sql<{ n: number }[]>`select count(*)::int as n from payment_exceptions where school_id = ${user.schoolId} and status = 'open'`,
  ]);
  const key = provider.toLowerCase(), https = site.startsWith("https://");
  const verified = gateway ? Boolean(events.last) : demo && Boolean(row?.webhook_verified);
  const button = <SubmitButton size="sm" variant="secondary" pendingText="Testing…" formAction={testGateway.bind(null, provider)} formNoValidate>Test connection</SubmitButton>;
  return (
    <>
      <PageHeader title="Payment gateway setup" subtitle="Configure online fee collection" actions={<ButtonLink href="/accountant/reconciliation?view=attempts" size="sm" variant="secondary">Payment attempts</ButtonLink>} />
      <div className="mb-4 space-y-3 empty:hidden">
        {typeof sp.error === "string" && <Notice tone="coral">{ERR[sp.error] ?? "Check the form."}{sp.error === "test" && typeof sp.detail === "string" ? ` ${sp.detail}` : ""}</Notice>}
        {sp.saved && <Notice>{g.offered ? "Saved. Families can now pay with this provider." : row?.enabled ? "Saved. Run a connection test before families can pay." : "Saved. Families are not offered this provider."}</Notice>}
        {sp.tested && <Notice>{demo ? "Connection test passed. This is a demo gateway: no real provider was contacted." : `Connection test passed: ${provider} accepted this school’s account.`}</Notice>}
        {sp.rules && <Notice>Online payment rules saved.</Notice>}
        {!manage && <Notice tone="blue">You can view these settings. Only a school administrator can change them.</Notice>}
        {open.n > 0 && <Notice tone="amber">{open.n} online payment{open.n === 1 ? " needs" : "s need"} review. <a className="font-bold underline" href="/accountant/reconciliation?view=exceptions">Open exceptions</a></Notice>}
      </div>
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {list.map((x) => (
          <a key={x.provider} href={`/accountant/gateways?provider=${encodeURIComponent(x.provider)}`} aria-current={x.provider === provider ? "true" : undefined} className={`rounded-16 border bg-paper p-5 shadow-card ${x.provider === provider ? "border-brand" : "border-line"}`}>
            <div className="flex items-center justify-between gap-2"><p className="text-[14px] font-bold text-ink">{x.provider}</p><Badge tone={MODE[x.mode].tone}>{MODE[x.mode].label}</Badge></div>
            <p className="mt-2 text-[12px] text-muted">{x.status === "connected" ? "Connected" : x.status === "error" ? "Connection error" : "Not connected"} · {x.offered ? "Shown to families" : "Hidden"}</p>
          </a>
        ))}
      </div>
      <form action={saveGateway}>
        <input type="hidden" name="provider" value={provider} />
        <BuilderLayout
          summary={[["Provider", provider], ["Mode", MODE[g.mode].label], ["Connection", g.status === "connected" ? "Connected" : g.status === "error" ? "Error" : "Not tested"], ["Merchant account", gateway ? maskId(gateway.merchant) : demo && row?.merchant_id ? maskId(row.merchant_id) : "None"], ["Shown to families", g.offered ? "Yes" : "No"]]}
          steps={[{ label: "Account on the server", done: Boolean(gateway) || demo }, { label: "Connection test", done: g.status === "connected" }, { label: "Notification received", done: verified }, { label: "Shown to families", done: g.offered }]}
          actions={<><ButtonLink href="/accountant/reconciliation" variant="secondary">Reconciliation</ButtonLink>{manage && (gateway || demoAllowed) && <SubmitButton>Save configuration</SubmitButton>}</>}
        >
          <Card className="p-6">
            <CardHeader title={provider} subtitle={row?.last_tested_at ? `Last tested ${ago(row.last_tested_at)}` : "Not tested yet"} action={manage && (gateway || (demo && row)) ? button : undefined} />
            <div className="mt-4 space-y-4">
              {!gateway && real && <Notice tone="amber"><strong>Setup problem.</strong> {g.problem}</Notice>}
              {!gateway && !real && <Notice tone="blue">{provider} has no live integration in School Pay yet{demoAllowed ? ". It can only be used with the demo checkout." : "."}</Notice>}
              {gateway?.mode === "sandbox" && <Notice tone="blue">Sandbox: families can walk through the payment, but no real money moves. Receipts made here are test data.</Notice>}
              {gateway && (
                <dl className="grid gap-4 text-[13px] sm:grid-cols-2">
                  <div><dt className="text-muted">Payment methods on this account</dt><dd className="mt-1 flex flex-wrap gap-2">{gateway.methods.map((m) => <Badge key={m.code} tone="mint">{m.label}</Badge>)}</dd></div>
                  <div><dt className="text-muted">Refunds</dt><dd className="font-bold text-ink">{gateway.refunds === "api" ? "Sent from School Pay" : `Made in the ${provider} portal, confirmed here`}</dd></div>
                  <div><dt className="text-muted">Credentials</dt><dd className="font-bold text-ink">Held in the server’s secret storage</dd></div>
                  <div><dt className="text-muted">Last verified notification</dt><dd className="font-bold text-ink">{events.last ? ago(events.last) : "None yet"}</dd></div>
                </dl>
              )}
              {gateway && events.rejected && <Notice tone="coral">A notification with a wrong signature was refused {ago(events.rejected)}. If payments stop confirming, check that the integrity salt on the server matches the {provider} portal.</Notice>}
              {demo && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField label="Merchant reference" name="merchant_id" hint="Demo only"><Input id="merchant_id" name="merchant_id" defaultValue={row?.merchant_id ?? ""} placeholder="MC12345" disabled={!manage} required /></FormField>
                  <FormField label="Secret key" name="secret" hint={row?.secret_hint ? `Stored: ${row.secret_hint}` : "Demo only, never enter a real key"}><Input id="secret" name="secret" type="password" autoComplete="off" disabled={!manage} placeholder={row?.secret_hint ? "Leave blank to keep it" : "Any text"} /></FormField>
                </div>
              )}
              {g.mode === "none" && demoAllowed && manage && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField label="Merchant reference" name="merchant_id" hint="Demo only"><Input id="merchant_id" name="merchant_id" placeholder="MC12345" required /></FormField>
                  <FormField label="Secret key" name="secret" hint="Demo only, never enter a real key"><Input id="secret" name="secret" type="password" autoComplete="off" placeholder="Any text" /></FormField>
                </div>
              )}
              {(gateway || demoAllowed) && <label className="flex items-center gap-2 text-[13px] font-bold text-ink"><input type="checkbox" name="enabled" defaultChecked={row?.enabled ?? false} disabled={!manage} /> Offer this provider on the family checkout</label>}
            </div>
          </Card>
          {provider === "JazzCash" && (
            <Card className="p-6">
              <CardHeader title="Addresses to register with JazzCash" subtitle="They belong to this school only. Enter them exactly in the JazzCash merchant portal." />
              <dl className="mt-4 space-y-3 text-[13px]">
                <div><dt className="text-muted">Return URL</dt><dd className="font-mono text-[12px] break-all text-ink">{site}/api/payments/return/{key}/{user.schoolId}</dd></div>
                <div><dt className="text-muted">IPN (notification) URL</dt><dd className="font-mono text-[12px] break-all text-ink">{site}/api/payments/ipn/{key}/{user.schoolId}</dd></div>
              </dl>
              {!https && <div className="mt-4"><Notice tone="amber">These addresses must start with https:// before JazzCash can use them.</Notice></div>}
            </Card>
          )}
        </BuilderLayout>
      </form>
      <Card className="mt-6 p-6" id="rules">
        <CardHeader title="Online payment rules" subtitle="They apply to every provider and to parents and students alike" />
        <form action={saveOnlineRules} className="mt-4 flex flex-wrap items-end gap-4">
          <label className="flex h-[44px] items-center gap-2 text-[13px] font-bold text-ink"><input type="checkbox" name="partial" defaultChecked={rules.onlinePartial} disabled={!manage} /> Families may pay part of an invoice</label>
          <FormField label="Smallest part payment (PKR)" name="minimum" className="w-[220px]"><Input id="minimum" name="minimum" type="number" min={1} step={1} defaultValue={rules.onlineMinimum} disabled={!manage} /></FormField>
          {manage && <SubmitButton variant="secondary">Save rules</SubmitButton>}
        </form>
        <p className="mt-3 text-[12px] text-muted">{rules.onlinePartial ? `Families can pay from ${pkr(rules.onlineMinimum)} up to the balance.` : "Families must pay the whole balance at once."}</p>
      </Card>
    </>
  );
}
