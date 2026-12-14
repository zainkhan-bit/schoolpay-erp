import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dateTime, num } from "@/lib/format";
import { AUDIENCES, CHANNELS, deliverDueJobs, fill, recipients, type Audience } from "@/lib/notify";
import { saveSchoolChannels, sendQueuedNow } from "@/lib/actions/alerts";
import { CATEGORIES, channelStatus, type Category } from "@/lib/delivery";
import { getSetting } from "@/lib/settings";
import { cancelJob, saveTemplate, scheduleNotification, sendTest } from "./actions";

export const metadata: Metadata = { title: "Notifications · School Pay" };
type T = { id: number; key: string; name: string; channel: keyof typeof CHANNELS; subject: string; body: string; enabled: boolean };
const ERR: Record<string, string> = {
  consent: "Confirm that recipients have opted in to messages on this channel.", empty: "No one matches this audience right now.", disabled: "This template is turned off. Enable it first.",
  at: "Choose a future date and time.", template: "Choose a template.", body: "Template name and message (10–1000 characters) are required.", sms_length: "SMS templates must be 320 characters or fewer.",
};

export default async function NotificationsPage({ searchParams }: PageProps<"/admin/notifications">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  await deliverDueJobs(user.schoolId);
  const [templates, jobs] = await Promise.all([
    sql<T[]>`select id, key, name, channel, subject, body, enabled from notification_templates where school_id = ${user.schoolId} order by id`,
    sql<{ id: number; title: string; channel: string; audience: string; scheduled_for: string; status: string; recipients: number; delivered: number }[]>`
    select id, title, channel, audience, scheduled_for::text, status, recipients, delivered from notification_jobs where school_id = ${user.schoolId} order by scheduled_for desc limit 12`,
  ]);
  const [channels, deliveries, totals] = await Promise.all([
    getSetting(user.schoolId, "notifications"),
    sql<{ id: number; channel: string; recipient: string; category: string; title: string; status: string; error: string; created_at: string; name: string | null }[]>`
      select d.id, d.channel, d.recipient, d.category, d.title, d.status, d.error, d.created_at::text, u.name
      from notification_deliveries d left join users u on u.id = d.user_id where d.school_id = ${user.schoolId} order by d.id desc limit 15`,
    sql<{ channel: string; status: string; n: number }[]>`
      select channel, status, count(*)::int as n from notification_deliveries where school_id = ${user.schoolId} and created_at > now() - interval '7 days' group by 1, 2`,
  ]);
  const live = channelStatus();
  const count = (channel: string, status?: string) => totals.filter((t) => t.channel === channel && (!status || t.status === status)).reduce((a, t) => a + t.n, 0);
  const tpl = templates.find((t) => t.id === Number(sp.template)) ?? templates[0];
  const channel = (typeof sp.channel === "string" && sp.channel in CHANNELS ? sp.channel : tpl?.channel ?? "sms") as keyof typeof CHANNELS;
  const audience = (typeof sp.audience === "string" && sp.audience in AUDIENCES ? sp.audience : "outstanding") as Audience;
  const list = await recipients(user.schoolId, audience);
  const reachable = list.filter((r) => (channel === "email" ? r.email : channel === "push" ? r.user_id : r.phone)).length;
  const preview = tpl && list[0] ? fill(tpl.body, list[0].vars) : tpl?.body ?? "";
  const editing = templates.find((t) => t.id === Number(sp.edit));
  return (
    <>
      <PageHeader title="Notifications" subtitle="Schedule SMS, WhatsApp, email and app messages from templates" />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      {sp.tested && <div className="mb-4"><Notice>Test sent to your notifications.</Notice></div>}
      {sp.sent && <div className="mb-4"><Notice>Message processed. Check the delivery log for channel outcomes.</Notice></div>}
      {sp.scheduled && <div className="mb-4"><Notice>Message scheduled.</Notice></div>}
      {sp.cancelled && <div className="mb-4"><Notice>Scheduled message cancelled.</Notice></div>}
      {sp.template_saved && <div className="mb-4"><Notice>Template saved.</Notice></div>}
      {sp.channels && <div className="mb-4"><Notice>Alert channels saved.</Notice></div>}
      {typeof sp.flushed === "string" && <div className="mb-4"><Notice>{Number(sp.flushed) ? `${num(Number(sp.flushed))} queued alerts processed.` : "Nothing was waiting in the queue."}</Notice></div>}

      <form>
        <BuilderLayout
          summary={[["Recipients", num(list.length)], ["Reachable by " + CHANNELS[channel], num(reachable)], ["Characters", preview.length]]}
          steps={[{ label: "Preview message", done: Boolean(preview) }, { label: "Consent check", done: false }, { label: "Test delivery", done: Boolean(sp.tested) }, { label: "Delivery history", done: jobs.length > 0 }]}
          actions={<><Button formAction={sendTest} variant="secondary">Send test to me</Button><Button formAction={scheduleNotification}>Schedule notification</Button></>}
          preview={
            <Card className="p-6">
              <CardHeader title="Preview" subtitle={list[0] ? `As ${list[0].name} will receive it` : "No recipients in this audience"} />
              <p className="mt-4 whitespace-pre-wrap rounded-12 bg-canvas p-4 text-[13px] text-ink" data-testid="notif-preview">{preview}</p>
              <label className="mt-4 flex items-start gap-2 text-[12px] text-muted"><input type="checkbox" name="consent" className="mt-[2px]" /> Recipients have opted in to {CHANNELS[channel]} messages. {list.length - reachable > 0 && `${list.length - reachable} without contact details will be skipped.`}</label>
            </Card>
          }
        >
          <Card className="p-6">
            <CardHeader title="Compose" subtitle="Change template, channel or audience and press Update preview" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Channel" name="channel"><Select id="channel" name="channel" defaultValue={channel}>{Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></FormField>
              <FormField label="Template" name="template"><Select id="template" name="template" defaultValue={tpl?.id}>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.enabled ? "" : " (off)"}</option>)}</Select></FormField>
              <FormField label="Audience" name="audience"><Select id="audience" name="audience" defaultValue={audience}>{Object.entries(AUDIENCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></FormField>
              <FormField label="Schedule" name="schedule"><Select id="schedule" name="schedule" defaultValue="tomorrow"><option value="now">Send now</option><option value="tomorrow">Tomorrow 09:00</option><option value="custom">Pick date and time</option></Select></FormField>
              <FormField label="Date and time (if picked)" name="at"><Input id="at" name="at" type="datetime-local" /></FormField>
              <div className="flex items-end"><Button formMethod="get" formAction="/admin/notifications" variant="secondary">Update preview</Button></div>
            </div>
          </Card>
        </BuilderLayout>
      </form>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card className="p-6">
          <CardHeader title="Delivery history" subtitle="Most recent first" />
          <ul className="mt-4 divide-y divide-line">
            {jobs.map((j) => (
              <li key={j.id} className="flex items-center justify-between gap-3 py-3 text-[12px]">
                <div><p className="font-bold text-ink">{j.title}</p><p className="text-muted">{CHANNELS[j.channel as keyof typeof CHANNELS]} · {AUDIENCES[j.audience as Audience] ?? j.audience} · {dateTime(j.scheduled_for)}</p></div>
                <div className="flex items-center gap-2">
                  <Badge tone={j.status === "sent" ? "mint" : j.status === "scheduled" ? "blue" : "gray"}>{j.status === "sent" ? `${j.channel === "sms" ? "SMS unavailable" : j.channel === "push" ? `${num(j.delivered)}/${num(j.recipients)} in app` : "Processed · see delivery log"}` : j.status}</Badge>
                  {j.status === "scheduled" && <form action={cancelJob.bind(null, j.id)}><Button size="sm" variant="secondary">Cancel</Button></form>}
                </div>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-6">
          <CardHeader title="Templates" subtitle="Use {{student_name}}, {{guardian_name}}, {{amount}}, {{due_date}}, {{school_name}}" />
          <ul className="mt-4 divide-y divide-line">
            {templates.map((t) => (
              <li key={t.id} className="py-3 text-[12px]">
                <div className="flex items-center justify-between gap-3">
                  <div><p className="font-bold text-ink">{t.name}</p><p className="text-muted">{CHANNELS[t.channel]} · {t.body.length} characters</p></div>
                  <div className="flex items-center gap-2"><Badge tone={t.enabled ? "mint" : "gray"}>{t.enabled ? "On" : "Off"}</Badge><ButtonLink href={`/admin/notifications?edit=${t.id}#tpl`} size="sm" variant="secondary">Edit</ButtonLink></div>
                </div>
                {editing?.id === t.id && (
                  <form action={saveTemplate.bind(null, t.id)} id="tpl" className="mt-3 space-y-3 rounded-12 bg-canvas p-4">
                    <FormField label="Name" name="name"><Input id="name" name="name" defaultValue={t.name} /></FormField>
                    {t.channel === "email" && <FormField label="Subject" name="subject"><Input id="subject" name="subject" defaultValue={t.subject} /></FormField>}
                    <FormField label="Message" name="body"><Textarea id="body" name="body" rows={4} defaultValue={t.body.replace(/\\n/g, "\n")} /></FormField>
                    <label className="flex items-center gap-2 text-[12px]"><input type="checkbox" name="enabled" defaultChecked={t.enabled} /> Enabled</label>
                    <div className="flex gap-2"><Button size="sm">Save template</Button><ButtonLink href="/admin/notifications" size="sm" variant="secondary">Close</ButtonLink></div>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <Card className="mt-6 p-6" id="alerts">
        <CardHeader title="Email and WhatsApp alerts" subtitle="Every app notification about fees, attendance, results, events, leave, announcements and admissions is also sent by email and WhatsApp, as each person chooses in Alert settings" />
        <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_2fr]">
          <form action={saveSchoolChannels} className="space-y-3 rounded-12 bg-canvas p-4">
            {(["email", "whatsapp"] as const).map((c) => (
              <label key={c} className="flex items-start gap-3 text-[13px]">
                <input type="checkbox" name={c} defaultChecked={channels[c]} className="mt-[3px]" />
                <span><span className="flex items-center gap-2 font-bold text-ink">{c === "email" ? "Email" : "WhatsApp"} <Badge tone={live[c] ? "mint" : "blue"}>{live[c] ? "Live" : "Demo mode"}</Badge></span>
                  <span className="block text-[12px] text-muted">Last 7 days: {num(count(c, "sent"))} sent · {num(count(c, "demo"))} demo · {num(count(c, "failed"))} failed · {num(count(c, "queued"))} waiting</span></span>
              </label>
            ))}
            <p className="text-[11px] text-muted">{live.whatsapp ? "WhatsApp goes only to people who opted in." : "Add the WhatsApp Business keys on the server to send for real. Until then alerts are logged as demo."} {live.email ? "" : "Email needs SMTP settings on the server."}</p>
            <div className="flex flex-wrap gap-2"><Button size="sm">Save channels</Button><Button size="sm" variant="secondary" formAction={sendQueuedNow}>Send queued now</Button></div>
          </form>
          <ul className="divide-y divide-line" data-testid="delivery-log">
            {deliveries.length === 0 && <li className="py-3 text-[12px] text-muted">No email or WhatsApp alerts yet.</li>}
            {deliveries.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 py-2 text-[12px]">
                <div className="min-w-0"><p className="truncate font-bold text-ink">{d.title}</p><p className="truncate text-muted">{d.channel === "whatsapp" ? "WhatsApp" : "Email"} · {d.name ?? d.recipient} · {CATEGORIES[d.category as Category] ?? "General"} · {dateTime(d.created_at)}{d.error ? ` · ${d.error}` : ""}</p></div>
                <Badge tone={d.status === "sent" ? "mint" : d.status === "demo" ? "blue" : d.status === "failed" ? "coral" : "amber"}>{d.status === "demo" ? "Demo" : d.status.charAt(0).toUpperCase() + d.status.slice(1)}</Badge>
              </li>
            ))}
          </ul>
        </div>
      </Card>
    </>
  );
}
