import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { saveAlertSettings, sendTestAlert } from "@/lib/actions/alerts";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { EmailForm, PendingEmail } from "@/components/features/email-address";
import { accountEmails } from "@/lib/personal-email";
import { MAILBOX_PROVIDERS, type MailboxProvider } from "@/lib/school-domain";
import { getSetting } from "@/lib/settings";
import { CATEGORIES, EMAIL_DEFAULT, WHATSAPP_DEFAULT, channelStatus, type Category } from "@/lib/delivery";
import { ago } from "@/lib/format";

export const metadata: Metadata = { title: "Alert settings · School Pay" };

const ERR: Record<string, string> = {
  number: "Enter a WhatsApp number with country code, for example +92 300 1234567.",
  limit: "You have sent several tests already. Try again in an hour.",
};
const STATUS: Record<string, { label: string; tone: "mint" | "blue" | "amber" | "coral" | "gray" }> = {
  sent: { label: "Sent", tone: "mint" }, demo: { label: "Demo (not sent)", tone: "blue" }, queued: { label: "Queued", tone: "amber" },
  sending: { label: "Sending", tone: "amber" }, failed: { label: "Failed", tone: "coral" }, skipped: { label: "Skipped", tone: "gray" },
};

const STATE_TONE: Record<string, "mint" | "amber" | "gray"> = { Verified: "mint", "Not verified": "amber" };
/** One place alerts can go. Its switch works once the address is proved. */
function Destination({ name, label, on, address, state, live, help }: { name: "email" | "mailbox"; label: string; on: boolean; address: string | null; state: string; live: boolean; help?: ReactNode }) {
  return (
    <div className="rounded-12 bg-canvas p-4" data-testid={`to-${name}`}>
      {address && <input type="hidden" name={`${name}_shown`} value="1" />}
      <label className="flex items-start gap-3 text-[13px]">
        <input type="checkbox" name={name} defaultChecked={Boolean(address) && on} disabled={!address} className="mt-[3px]" />
        <span className="min-w-0"><span className="flex flex-wrap items-center gap-2 font-bold text-ink">{label} <Badge tone={STATE_TONE[state] ?? "gray"}>{state}</Badge>{address && !live && <Badge tone="blue">Not sending now</Badge>}</span>
          {address && <span className="block text-[12px] break-all text-muted">Sent to {address}</span>}</span>
      </label>
      {help && <p className="mt-2 ps-7 text-[12px] text-muted">{help}</p>}
    </div>
  );
}

export default async function AlertSettingsPage({ searchParams }: PageProps<"/account/notifications">) {
  const user = await requireUser();
  const sp = await searchParams;
  const [[u], recent, emails, school, [host]] = await Promise.all([
    sql<{ phone: string; on_email: boolean | null; on_mailbox: boolean | null; on_wa: boolean | null; wa: string | null; email_categories: string[] | null; whatsapp_categories: string[] | null }[]>`
      select u.phone, ns.email as on_email, ns.mailbox as on_mailbox, ns.whatsapp as on_wa, ns.whatsapp_number as wa, ns.email_categories, ns.whatsapp_categories
      from users u left join notification_settings ns on ns.user_id = u.id where u.id = ${user.id}`,
    sql<{ id: number; channel: string; destination: string; title: string; status: string; error: string; created_at: string }[]>`
      select id, channel, destination, title, status, error, created_at::text from notification_deliveries where user_id = ${user.id} order by id desc limit 10`,
    accountEmails(user.id),
    user.schoolId ? getSetting(user.schoolId, "notifications") : null,
    user.schoolId ? sql<{ provider: MailboxProvider | null; domain: string; ready: boolean }[]>`select mailbox_provider as provider, email_domain as domain, mailbox_allowed(id, 'x@' || coalesce(email_domain, '')) as ready from schools where id = ${user.schoolId}` : [],
  ]);
  const live = channelStatus();
  const schoolEmail = school?.email !== false, mailboxReady = Boolean(host?.ready);
  const same = emails.personal !== null && emails.personal === emails.mailbox;
  const waOn = u.on_wa ?? false;
  const emailCats = new Set(u.email_categories ?? EMAIL_DEFAULT);
  const waCats = new Set(u.whatsapp_categories ?? WHATSAPP_DEFAULT);
  // Families never get staff or admissions alerts, so those topics are left out for them.
  const topics = (Object.entries(CATEGORIES) as [Category, string][]).filter(([k]) => !(["parent", "student"].includes(user.role) && (k === "staff" || k === "admissions")));
  const tested = typeof sp.tested === "string" ? Number(sp.tested) : null;
  return (
    <>
      <PageHeader title="Alert settings" subtitle="Choose how School Pay tells you about fees, attendance, results and school news" actions={<ButtonLink href="/notifications" variant="secondary" size="sm">All notifications</ButtonLink>} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>Alert settings saved.</Notice></div>}
      {tested !== null && <div className="mb-4"><Notice tone={tested ? "mint" : "amber"}>{tested ? "Test alert sent. Check the list below for how each channel went." : "Test added to your notifications. Turn on an email address or WhatsApp to get it there too."}</Notice></div>}
      {sp.mailbox && <div className="mb-4"><Notice>School mailbox verified. Turn it on below to get alerts there.</Notice></div>}
      {!schoolEmail && <div className="mb-4"><Notice tone="amber">Your school has turned email alerts off. You still get everything in the app, and password resets still work.</Notice></div>}
      <form action={saveAlertSettings} className="grid gap-6 xl:grid-cols-[1fr_1.3fr]">
        <Card className="p-6">
          <CardHeader title="Channels" subtitle="App notifications are always on" />
          <div className="mt-4 space-y-4">
            <Destination name="email" label="Personal email" on={u.on_email ?? false} address={emails.personal} live={live.email && schoolEmail}
              state={emails.personal ? "Verified" : emails.personalPending || emails.signInEmail ? "Not verified" : "Not added"}
              help={emails.personal ? undefined : <>Nothing is sent until you verify an address. <Link href="/account#email" className="font-bold text-brand underline">Verify a personal email</Link></>} />
            {user.schoolId && <Destination name="mailbox" label="School mailbox" on={u.on_mailbox ?? false} address={mailboxReady ? emails.mailbox : null} live={live.email && schoolEmail}
              state={!mailboxReady ? "Not available" : emails.mailbox ? "Verified" : emails.mailboxPending ? "Not verified" : "Not added"}
              help={!mailboxReady ? "Your school has not connected real mailboxes. Your school login ID is only for signing in." : !emails.mailbox ? "Add and confirm your mailbox below first." : same ? "The same address as your personal email: with both on you still get one copy." : undefined} />}
            <div className="rounded-12 bg-canvas p-4">
              <label className="flex items-start gap-3 text-[13px]">
                <input type="checkbox" name="whatsapp" defaultChecked={waOn} className="mt-[3px]" />
                <span><span className="flex items-center gap-2 font-bold text-ink">WhatsApp <Badge tone={live.whatsapp ? "mint" : "blue"}>{live.whatsapp ? "Live" : "Demo mode"}</Badge></span>
                  <span className="block text-[12px] text-muted">I agree to get school alerts on WhatsApp. I can turn this off at any time.</span></span>
              </label>
              <div className="mt-3">
                <FormField label="WhatsApp number" name="whatsapp_number" hint={u.phone ? `Leave empty to use your profile phone (${u.phone})` : "Include the country code"}>
                  <Input id="whatsapp_number" name="whatsapp_number" defaultValue={u.wa ?? ""} placeholder="+92 300 1234567" inputMode="tel" />
                </FormField>
              </div>
            </div>
            {(!live.email || !live.whatsapp) && <p className="text-[11px] text-muted">In demo mode alerts are prepared and logged, but not sent. They go out once the school connects its email or WhatsApp account.</p>}
          </div>
        </Card>
        <Card className="p-6">
          <CardHeader title="What to send where" subtitle="The email topics apply to your personal email and your school mailbox" />
          <div className="-mx-1 mt-4 overflow-x-auto px-1">
            <table className="w-full min-w-[420px] text-[12px]">
              <caption className="sr-only">Alert topics by channel</caption>
              <thead><tr className="border-b border-line text-[10px] font-bold text-muted uppercase"><th scope="col" className="py-2 text-left">Topic</th><th scope="col" className="w-20 py-2 text-center">Email</th><th scope="col" className="w-20 py-2 text-center">WhatsApp</th></tr></thead>
              <tbody className="divide-y divide-line">
                {topics.map(([k, label]) => (
                  <tr key={k}>
                    <th scope="row" className="py-3 text-left font-normal text-ink">{label}</th>
                    <td className="text-center"><input type="checkbox" name={`email_${k}`} defaultChecked={emailCats.has(k)} aria-label={`${label} by email`} /></td>
                    <td className="text-center"><input type="checkbox" name={`wa_${k}`} defaultChecked={waCats.has(k)} aria-label={`${label} on WhatsApp`} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex flex-wrap justify-end gap-3"><SubmitButton>Save alert settings</SubmitButton></div>
        </Card>
      </form>
      {mailboxReady && (
        <Card className="mt-6 p-6" id="mailbox">
          <CardHeader title="Your school mailbox" subtitle={`Real email on ${host!.domain}${host!.provider ? ` · ${MAILBOX_PROVIDERS[host!.provider]}` : ""}. For alerts only: it can’t reset your password.`} />
          {(emails.mailbox || emails.mailboxPending) && <p className="mt-4 text-[13px] break-all text-ink">{emails.mailboxPending ?? emails.mailbox} <Badge tone={emails.mailboxPending ? "amber" : "mint"}>{emails.mailboxPending ? "Waiting for confirmation" : "Verified"}</Badge></p>}
          {emails.mailboxPending && <PendingEmail kind="mailbox" />}
          <EmailForm kind="mailbox" label="School mailbox" summary={emails.mailbox || emails.mailboxPending ? "Use a different mailbox" : "Add your school mailbox"} open={!emails.mailbox && !emails.mailboxPending} placeholder={`name@${host!.domain}`} />
        </Card>
      )}
      <Card className="mt-6 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardHeader title="Recent email and WhatsApp alerts" subtitle="Your last 10" />
          <form action={sendTestAlert}><Button size="sm" variant="secondary">Send me a test alert</Button></form>
        </div>
        {recent.length === 0 ? <p className="mt-4 text-[12px] text-muted">Nothing sent to you by email or WhatsApp yet.</p> : (
          <ul className="mt-4 divide-y divide-line" data-testid="my-deliveries">
            {recent.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 py-3 text-[12px]">
                <div className="min-w-0"><p className="truncate font-bold text-ink">{r.title}</p><p className="text-muted">{r.channel === "whatsapp" ? "WhatsApp" : r.destination === "mailbox" ? "School mailbox" : "Personal email"} · {ago(r.created_at)}{r.error ? ` · ${r.error}` : ""}</p></div>
                <Badge tone={STATUS[r.status]?.tone ?? "gray"}>{STATUS[r.status]?.label ?? r.status}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
