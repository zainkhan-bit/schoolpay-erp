import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { saveGateway, testGateway } from "@/lib/actions/finance";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago } from "@/lib/format";

export const metadata: Metadata = { title: "Payment gateways · School Pay" };
const PROVIDERS = ["JazzCash", "Easypaisa", "Stripe", "1LINK / bank transfer"];
type G = { provider: string; mode: string; merchant_id: string; enabled: boolean; status: string; secret_hint: string; webhook_verified: boolean; last_tested_at: string | null };
const ERR: Record<string, string> = { merchant_id: "Merchant reference: 4–40 letters, numbers, dashes or underscores.", secret: "Enter the secret key. It is kept on the server and never shown again.", test: "Connection test failed. Check the merchant reference and secret with your provider.", provider: "Choose a provider." };

export default async function Gateways({ searchParams }: PageProps<"/accountant/gateways">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const sp = await searchParams;
  const list = await sql<G[]>`select provider, mode, merchant_id, enabled, status, secret_hint, webhook_verified, last_tested_at::text from payment_gateways where school_id = ${user.schoolId} order by provider`;
  const provider = PROVIDERS.find((p) => p === sp.provider) ?? list[0]?.provider ?? PROVIDERS[0];
  const g = list.find((x) => x.provider === provider);
  const [settled] = await sql<{ n: number }[]>`select count(*)::int as n from payments where school_id = ${user.schoolId} and gateway = ${provider} and reconciled`;
  return (
    <>
      <PageHeader title="Payment gateway setup" subtitle="Configure online fee collection" />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>Configuration saved. Run a connection test before families can pay.</Notice></div>}
      {sp.tested && <div className="mb-4"><Notice>Connection test passed and the webhook signature was verified.</Notice></div>}
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {list.map((x) => (
          <a key={x.provider} href={`/accountant/gateways?provider=${encodeURIComponent(x.provider)}`} className={`rounded-16 border bg-paper p-5 shadow-card ${x.provider === provider ? "border-brand" : "border-line"}`}>
            <div className="flex items-center justify-between"><p className="text-[14px] font-bold text-ink">{x.provider}</p><Badge tone={x.status === "connected" ? "mint" : x.status === "error" ? "coral" : "gray"}>{x.status.replace("_", " ")}</Badge></div>
            <p className="mt-2 text-[12px] text-muted">{x.mode === "live" ? "Live" : "Sandbox"} · {x.enabled ? "Shown to families" : "Hidden"}</p>
          </a>
        ))}
      </div>
      <form action={saveGateway}>
        <BuilderLayout
          summary={[["Provider", provider], ["Merchant reference", g?.merchant_id || "Not configured"], ["Mode", g?.mode === "live" ? "Live" : "Sandbox"], ["Webhook status", g?.webhook_verified ? "Verified" : "Not connected"]]}
          steps={[{ label: "Test connection", done: g?.status === "connected" }, { label: "Secret stored on server", done: Boolean(g?.secret_hint) }, { label: "Webhook verification", done: Boolean(g?.webhook_verified) }, { label: "Reconciliation", done: settled.n > 0 }]}
          actions={<><ButtonLink href="/accountant" variant="secondary">Cancel</ButtonLink><Button>Save configuration</Button></>}
        >
          <Card className="p-6">
            <CardHeader title="Details" subtitle="Review the information before saving." action={g && <Button size="sm" variant="secondary" formAction={testGateway.bind(null, provider)}>Test connection</Button>} />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Provider" name="provider"><Select id="provider" name="provider" defaultValue={provider}>{PROVIDERS.map((p) => <option key={p}>{p}</option>)}</Select></FormField>
              <FormField label="Merchant reference" name="merchant_id"><Input id="merchant_id" name="merchant_id" defaultValue={g?.merchant_id ?? ""} placeholder="MC12345" required /></FormField>
              <FormField label="Mode" name="mode"><Select id="mode" name="mode" defaultValue={g?.mode ?? "test"}><option value="test">Sandbox</option><option value="live">Live</option></Select></FormField>
              <FormField label="Secret key" name="secret" hint={g?.secret_hint ? `Stored: ${g.secret_hint}` : undefined}><Input id="secret" name="secret" type="password" autoComplete="off" placeholder={g?.secret_hint ? "Leave blank to keep the stored key" : "Paste the integrity / secret key"} /></FormField>
              <label className="flex items-center gap-2 text-[13px] font-bold text-ink sm:col-span-2"><input type="checkbox" name="enabled" defaultChecked={g?.enabled ?? false} /> Offer this method on the family checkout</label>
              {g?.last_tested_at && <p className="text-[11px] text-muted sm:col-span-2">Last tested {ago(g.last_tested_at)}</p>}
            </div>
          </Card>
        </BuilderLayout>
      </form>
    </>
  );
}
